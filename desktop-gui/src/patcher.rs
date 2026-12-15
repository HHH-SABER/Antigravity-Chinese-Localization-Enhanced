use crate::asar::{
    inspect_asar, is_reparse_or_symlink, read_asar_header, read_entry_bytes, read_package_version,
    repack_asar, resolve_entry, sha256_file_hex, AsarMarkers,
};
use crate::bundle::{PatchBundle, PatchOp};
use crate::process::{
    is_antigravity_running, launch_antigravity, resolve_resources_dir, stop_antigravity_processes,
};
use chrono::Local;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatchMode {
    Full,
    EnhancerOnly,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchApplyStats {
    pub modified_files: usize,
    pub replaced_count: usize,
    pub already_count: usize,
    pub missed_count: usize,
    pub injected_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStatus {
    pub app_dir: String,
    pub resources_dir: String,
    pub asar_path: String,
    pub is_installed: bool,
    pub app_version: Option<String>,
    pub target_version: String,
    pub version_matches: bool,
    pub is_localized: bool,
    pub has_prompt_enhancer: bool,
    pub is_running: bool,
    pub has_clean_backup: bool,
    pub backup_version: Option<String>,
    pub backup_status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ReplaceOutcome {
    Replaced(String),
    Already,
    Missing,
}

fn normalize_lf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

fn apply_text_replacement(content: &str, target: &str, replacement: &str) -> ReplaceOutcome {
    let mut eff_target = target.to_string();
    let mut eff_replacement = replacement.to_string();

    if content.contains("\r\n") && (target.contains('\n') || replacement.contains('\n')) {
        let crlf_target = normalize_lf(target).replace('\n', "\r\n");
        let crlf_replacement = normalize_lf(replacement).replace('\n', "\r\n");
        if content.contains(&crlf_target) || content.contains(&crlf_replacement) {
            eff_target = crlf_target;
            eff_replacement = crlf_replacement;
        }
    }

    let lf_replacement = normalize_lf(replacement);
    let crlf_replacement_check = lf_replacement.replace('\n', "\r\n");
    let already_has_replacement = content.contains(&eff_replacement)
        || content.contains(&lf_replacement)
        || content.contains(&crlf_replacement_check);

    if eff_replacement.contains(&eff_target) && already_has_replacement {
        return ReplaceOutcome::Already;
    }
    if !content.contains(&eff_target) {
        if already_has_replacement {
            return ReplaceOutcome::Already;
        }
        return ReplaceOutcome::Missing;
    }

    ReplaceOutcome::Replaced(content.replace(&eff_target, &eff_replacement))
}

fn inject_or_update_block(
    existing_raw: &str,
    content: &str,
    start_marker: &str,
    end_marker: Option<&str>,
) -> String {
    let normalized_payload = normalize_lf(content).replace('\r', "");
    let normalized_existing = normalize_lf(existing_raw).replace('\r', "");

    if let Some(start_idx) = normalized_existing.find(start_marker) {
        let before = normalized_existing[..start_idx].trim_end();
        let mut after = String::new();
        if let Some(end_m) = end_marker {
            if let Some(rel_end) = normalized_existing[start_idx..].find(end_m) {
                let end_pos = start_idx + rel_end + end_m.len();
                let trailing = normalized_existing[end_pos..].trim_start_matches('\n');
                if !trailing.is_empty() {
                    after.push_str("\n\n");
                    after.push_str(trailing);
                }
            }
        }
        let mut out = if before.is_empty() {
            normalized_payload
        } else {
            format!("{before}\n\n{normalized_payload}")
        };
        out.push_str(&after);
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out
    } else {
        let base = normalized_existing.trim_end();
        let mut out = if base.is_empty() {
            normalized_payload
        } else {
            format!("{base}\n\n{normalized_payload}")
        };
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out
    }
}

pub fn apply_ops_to_asar<F>(
    src_asar: &Path,
    out_asar: &Path,
    bundle: &PatchBundle,
    mode: PatchMode,
    mut log_cb: F,
) -> Result<PatchApplyStats, String>
where
    F: FnMut(&str, &str),
{
    let ops: &[PatchOp] = match mode {
        PatchMode::Full => &bundle.full_ops,
        PatchMode::EnhancerOnly => &bundle.enhancer_only_ops,
    };

    let mut needed_files: Vec<String> = Vec::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    for op in ops {
        let f = match op {
            PatchOp::Replace { file, .. }
            | PatchOp::Inject { file, .. }
            | PatchOp::InjectInline { file, .. } => file,
        };
        if seen_files.insert(f.clone()) {
            needed_files.push(f.clone());
        }
    }

    let mut src_file = File::open(src_asar).map_err(|e| format!("打开源 ASAR 失败: {e}"))?;
    let archive_size = src_file
        .metadata()
        .map_err(|e| format!("读取源 ASAR 大小失败: {e}"))?
        .len();
    let header = read_asar_header(&mut src_file, archive_size)?;

    let mut contents: HashMap<String, String> = HashMap::new();
    for rel in &needed_files {
        if let Some(entry) = resolve_entry(&header.tree, rel, header.header_size, archive_size) {
            if entry.unpacked {
                return Err(format!("不支持直接重写 unpacked 目标文件: {rel}"));
            }
            let bytes = read_entry_bytes(&mut src_file, src_asar, &entry, rel)?;
            let text = String::from_utf8(bytes)
                .map_err(|e| format!("解码 ASAR 条目 {rel} 为 UTF-8 失败: {e}"))?;
            contents.insert(rel.clone(), text);
        }
    }
    drop(src_file);

    let mut dirty_files: HashSet<String> = HashSet::new();
    let mut stats = PatchApplyStats {
        modified_files: 0,
        replaced_count: 0,
        already_count: 0,
        missed_count: 0,
        injected_count: 0,
    };

    for op in ops {
        match op {
            PatchOp::Replace {
                file,
                target,
                replacement,
                require_contains,
                before_marker,
            } => {
                let Some(text) = contents.get_mut(file) else {
                    stats.missed_count += 1;
                    continue;
                };
                if let Some(req) = require_contains {
                    if !text.contains(req) {
                        continue;
                    }
                }
                if let Some(marker) = before_marker {
                    let (head, tail) = match text.find(marker) {
                        Some(idx) => (&text[..idx], &text[idx..]),
                        None => (text.as_str(), ""),
                    };
                    match apply_text_replacement(head, target, replacement) {
                        ReplaceOutcome::Replaced(new_head) => {
                            *text = format!("{new_head}{tail}");
                            dirty_files.insert(file.clone());
                            stats.replaced_count += 1;
                        }
                        ReplaceOutcome::Already => {
                            stats.already_count += 1;
                        }
                        ReplaceOutcome::Missing => {
                            stats.missed_count += 1;
                        }
                    }
                    continue;
                }

                match apply_text_replacement(text, target, replacement) {
                    ReplaceOutcome::Replaced(updated) => {
                        *text = updated;
                        dirty_files.insert(file.clone());
                        stats.replaced_count += 1;
                    }
                    ReplaceOutcome::Already => {
                        stats.already_count += 1;
                    }
                    ReplaceOutcome::Missing => {
                        stats.missed_count += 1;
                    }
                }
            }
            PatchOp::Inject {
                file,
                start_marker,
                end_marker,
                payload_key,
                desc,
            } => {
                let Some(payload) = bundle.payloads.get(payload_key) else {
                    return Err(format!("内置清单缺少 payload: {payload_key}"));
                };
                let Some(text) = contents.get_mut(file) else {
                    return Err(format!("ASAR 内缺少关键注入目标文件: {file}"));
                };
                let updated =
                    inject_or_update_block(text, payload, start_marker, end_marker.as_deref());
                if updated != *text {
                    *text = updated;
                    dirty_files.insert(file.clone());
                }
                stats.injected_count += 1;
                if !desc.is_empty() {
                    log_cb("info", &format!("已注入/更新 {file}: {desc}"));
                }
            }
            PatchOp::InjectInline {
                file,
                start_marker,
                end_marker,
                content,
                desc,
            } => {
                let Some(text) = contents.get_mut(file) else {
                    return Err(format!("ASAR 内缺少内联注入目标文件: {file}"));
                };
                let updated =
                    inject_or_update_block(text, content, start_marker, end_marker.as_deref());
                if updated != *text {
                    *text = updated;
                    dirty_files.insert(file.clone());
                }
                stats.injected_count += 1;
                if !desc.is_empty() {
                    log_cb("info", &format!("已注入/更新 {file}: {desc}"));
                }
            }
        }
    }

    let mut modified_bytes: HashMap<String, Vec<u8>> = HashMap::new();
    for file in &dirty_files {
        if let Some(text) = contents.remove(file) {
            modified_bytes.insert(file.clone(), text.into_bytes());
        }
    }
    stats.modified_files = modified_bytes.len();

    log_cb(
        "info",
        &format!(
            "正在重打包 ASAR（修改 {} 个文件，命中 {} 处替换，注入 {} 处模块）...",
            stats.modified_files, stats.replaced_count, stats.injected_count
        ),
    );
    repack_asar(src_asar, out_asar, &modified_bytes)?;
    Ok(stats)
}

fn find_clean_backup(resources_dir: &Path, expected_ver: Option<&str>) -> Option<(PathBuf, String)> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let primary = resources_dir.join("app.asar.bak");
    if primary.exists() {
        candidates.push(primary);
    }
    if let Ok(entries) = fs::read_dir(resources_dir) {
        let mut extras: Vec<(std::time::SystemTime, PathBuf)> = entries
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                if name.contains(".temp.") {
                    return None;
                }
                if name.starts_with("app.asar.bak.") || name.starts_with("app.asar.backup-") {
                    let p = e.path();
                    if p.is_file() {
                        let m = e
                            .metadata()
                            .and_then(|m| m.modified())
                            .unwrap_or(std::time::UNIX_EPOCH);
                        return Some((m, p));
                    }
                }
                None
            })
            .collect();
        extras.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, p) in extras {
            candidates.push(p);
        }
    }

    for cand in candidates {
        if is_reparse_or_symlink(&cand) {
            continue;
        }
        let Ok(markers) = inspect_asar(&cand) else {
            continue;
        };
        if markers.has_localization || markers.has_prompt_enhancer {
            continue;
        }
        let Some(ver) = markers.version else {
            continue;
        };
        if let Some(exp) = expected_ver {
            if ver != exp {
                continue;
            }
        }
        return Some((cand, ver));
    }
    None
}

pub fn check_client_status(app_dir: &Path, bundle: &PatchBundle) -> ClientStatus {
    let resources_dir = resolve_resources_dir(app_dir);
    let asar_path = resources_dir.join("app.asar");
    let running = is_antigravity_running();

    if !asar_path.exists() {
        return ClientStatus {
            app_dir: app_dir.display().to_string(),
            resources_dir: resources_dir.display().to_string(),
            asar_path: asar_path.display().to_string(),
            is_installed: false,
            app_version: None,
            target_version: bundle.version.clone(),
            version_matches: false,
            is_localized: false,
            has_prompt_enhancer: false,
            is_running: running,
            has_clean_backup: false,
            backup_version: None,
            backup_status: "none".to_string(),
        };
    }

    let markers = inspect_asar(&asar_path).unwrap_or_default();
    let app_ver = markers.version.clone();
    let version_matches = app_ver
        .as_deref()
        .map(|v| bundle.supports_version(v))
        .unwrap_or(false);

    let primary_bak = resources_dir.join("app.asar.bak");
    let (has_clean_backup, backup_version, backup_status) =
        if let Some((_, ver)) = find_clean_backup(&resources_dir, app_ver.as_deref()) {
            (true, Some(ver), "clean_match".to_string())
        } else if primary_bak.exists() {
            match inspect_asar(&primary_bak) {
                Ok(m) if m.has_localization || m.has_prompt_enhancer => {
                    (false, m.version, "polluted".to_string())
                }
                Ok(m) => (false, m.version, "stale".to_string()),
                Err(_) => (false, None, "invalid".to_string()),
            }
        } else {
            (false, None, "none".to_string())
        };

    ClientStatus {
        app_dir: app_dir.display().to_string(),
        resources_dir: resources_dir.display().to_string(),
        asar_path: asar_path.display().to_string(),
        is_installed: true,
        app_version: app_ver,
        target_version: bundle.version.clone(),
        version_matches,
        is_localized: markers.has_localization,
        has_prompt_enhancer: markers.has_prompt_enhancer,
        is_running: running,
        has_clean_backup,
        backup_version,
        backup_status,
    }
}

fn replace_file_safely(temp_file: &Path, dest_file: &Path) -> Result<(), String> {
    let mut last_err = String::new();
    for attempt in 0..5 {
        if dest_file.exists() {
            // Atomic replacement via remove + rename after closing all handles
            let backup_swap = dest_file.with_extension("asar.temp.old");
            if backup_swap.exists() {
                let _ = fs::remove_file(&backup_swap);
            }
            match fs::rename(dest_file, &backup_swap) {
                Ok(()) => match fs::rename(temp_file, dest_file) {
                    Ok(()) => {
                        let _ = fs::remove_file(&backup_swap);
                        return Ok(());
                    }
                    Err(e) => {
                        let _ = fs::rename(&backup_swap, dest_file);
                        last_err = format!("写入目标文件失败: {e}");
                    }
                },
                Err(e) => {
                    last_err = format!("目标文件被占用或无写权限: {e}");
                }
            }
        } else {
            match fs::rename(temp_file, dest_file) {
                Ok(()) => return Ok(()),
                Err(e) => {
                    last_err = format!("移动文件失败: {e}");
                }
            }
        }
        if attempt < 4 {
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    Err(last_err)
}

fn ensure_clean_backup<F>(
    resources_dir: &Path,
    asar_path: &Path,
    app_ver: &str,
    current_markers: &AsarMarkers,
    log_cb: &mut F,
) -> Result<Option<PathBuf>, String>
where
    F: FnMut(&str, &str),
{
    if let Some((clean_path, clean_ver)) = find_clean_backup(resources_dir, Some(app_ver)) {
        log_cb(
            "info",
            &format!(
                "已校验纯净原版备份可用: {} (v{})",
                clean_path.file_name().unwrap_or_default().to_string_lossy(),
                clean_ver
            ),
        );
        return Ok(Some(clean_path));
    }

    if current_markers.has_localization || current_markers.has_prompt_enhancer {
        log_cb(
            "warn",
            "当前 app.asar 已含补丁且未找到同版本纯净备份，跳过覆盖 app.asar.bak 以避免污染备份。",
        );
        return Ok(None);
    }

    let primary_bak = resources_dir.join("app.asar.bak");
    if primary_bak.exists() {
        if let Ok(old_m) = inspect_asar(&primary_bak) {
            if !old_m.has_localization && !old_m.has_prompt_enhancer {
                let old_ver = old_m.version.unwrap_or_else(|| "unknown".to_string());
                let stamp = Local::now().format("%H%M%S").to_string();
                let archive = resources_dir.join(format!("app.asar.bak.{old_ver}.{stamp}"));
                let _ = fs::copy(&primary_bak, &archive);
                log_cb(
                    "info",
                    &format!(
                        "已将旧版本原版备份归档到 {}",
                        archive.file_name().unwrap_or_default().to_string_lossy()
                    ),
                );
            }
        }
    }

    let tmp_bak = resources_dir.join(format!("app.asar.temp.bak.{}", std::process::id()));
    fs::copy(asar_path, &tmp_bak).map_err(|e| format!("复制原版备份失败: {e}"))?;
    let src_sha = sha256_file_hex(asar_path)?;
    let bak_sha = sha256_file_hex(&tmp_bak)?;
    if src_sha != bak_sha {
        let _ = fs::remove_file(&tmp_bak);
        return Err("原版备份 SHA-256 校验不一致".to_string());
    }
    replace_file_safely(&tmp_bak, &primary_bak)?;
    log_cb(
        "success",
        &format!("已生成官方原版备份: app.asar.bak (v{app_ver})"),
    );
    Ok(Some(primary_bak))
}

pub fn install_patch<F>(
    app_dir: &Path,
    bundle: &PatchBundle,
    mode: PatchMode,
    auto_launch: bool,
    mut log_cb: F,
) -> Result<PatchApplyStats, String>
where
    F: FnMut(&str, &str),
{
    let resources_dir = resolve_resources_dir(app_dir);
    let asar_path = resources_dir.join("app.asar");

    if !asar_path.exists() {
        return Err(format!("未找到官方客户端包: {}", asar_path.display()));
    }
    if is_reparse_or_symlink(&asar_path) || is_reparse_or_symlink(&resources_dir) {
        return Err("安全拦截：目标路径包含符号链接或重解析点".to_string());
    }

    let markers = inspect_asar(&asar_path)?;
    let app_ver = markers
        .version
        .clone()
        .ok_or_else(|| "无法读取当前客户端 app.asar 版本信息".to_string())?;

    if mode == PatchMode::Full && !bundle.supports_version(&app_ver) {
        return Err(format!(
            "版本不匹配安全拦截：当前客户端为 v{app_ver}，本工具箱全量汉化适配 {}。为避免客户端白屏，已中止写入（若仅需✨提示词增强与「译」思考翻译，可点击「仅装增强插件」尝试通用注入）。",
            bundle.supported_versions_display()
        ));
    }
    if mode == PatchMode::EnhancerOnly && !bundle.supports_version(&app_ver) {
        log_cb(
            "warn",
            &format!(
                "提示：客户端为 v{app_ver}（工具箱参考适配 {}），纯增强插件仅按标记安全注入 preload.js / ipcHandlers.js。",
                bundle.supported_versions_display()
            ),
        );
    }

    if is_antigravity_running() {
        log_cb("info", "正在关闭运行中的 Antigravity 及语言服务器进程...");
        stop_antigravity_processes()?;
        log_cb("info", "已解除文件占用。");
    }

    let clean_bak =
        ensure_clean_backup(&resources_dir, &asar_path, &app_ver, &markers, &mut log_cb)?;

    let source_asar = if mode == PatchMode::EnhancerOnly && markers.has_localization {
        if let Some(ref clean_path) = clean_bak {
            log_cb(
                "info",
                "检测到当前客户端已汉化，将从纯净英文备份还原基底并仅注入提示词增强插件...",
            );
            clean_path.clone()
        } else {
            return Err(
                "当前客户端已处于汉化状态且缺少同版本纯净英文备份，无法切回英文原版并仅装增强插件。"
                    .to_string(),
            );
        }
    } else {
        asar_path.clone()
    };

    let tmp_out = resources_dir.join(format!("app.asar.temp.patch.{}", std::process::id()));
    let apply_res = apply_ops_to_asar(&source_asar, &tmp_out, bundle, mode, &mut log_cb);
    let stats = match apply_res {
        Ok(s) => s,
        Err(e) => {
            let _ = fs::remove_file(&tmp_out);
            return Err(e);
        }
    };

    let out_markers = inspect_asar(&tmp_out)?;
    if out_markers.version.as_deref() != Some(app_ver.as_str()) {
        let _ = fs::remove_file(&tmp_out);
        return Err("打包后版本校验不一致，已安全回滚".to_string());
    }
    if !out_markers.has_prompt_enhancer {
        let _ = fs::remove_file(&tmp_out);
        return Err("打包后未检测到提示词增强注入标记，已中止覆盖".to_string());
    }
    if mode == PatchMode::Full && !out_markers.has_localization {
        let _ = fs::remove_file(&tmp_out);
        return Err("打包后未检测到中文汉化引擎标记，已中止覆盖".to_string());
    }

    let tmp_sha = sha256_file_hex(&tmp_out)?;
    replace_file_safely(&tmp_out, &asar_path)?;
    let final_sha = sha256_file_hex(&asar_path)?;
    if tmp_sha != final_sha {
        return Err("写入后 SHA-256 校验不一致，请立即使用「还原英文原版」恢复".to_string());
    }

    log_cb(
        "success",
        &format!("部署完成并校验通过！SHA-256: {final_sha}"),
    );

    if auto_launch {
        log_cb("info", "正在重新启动 Antigravity...");
        launch_antigravity(app_dir)?;
    }

    Ok(stats)
}

pub fn restore_official<F>(
    app_dir: &Path,
    auto_launch: bool,
    mut log_cb: F,
) -> Result<String, String>
where
    F: FnMut(&str, &str),
{
    let resources_dir = resolve_resources_dir(app_dir);
    let asar_path = resources_dir.join("app.asar");
    if !asar_path.exists() {
        return Err(format!("未找到客户端包: {}", asar_path.display()));
    }
    if is_reparse_or_symlink(&asar_path) || is_reparse_or_symlink(&resources_dir) {
        return Err("安全拦截：目标路径包含符号链接或重解析点".to_string());
    }

    let markers = inspect_asar(&asar_path)?;
    if !markers.has_localization && !markers.has_prompt_enhancer {
        log_cb("info", "当前客户端已经是官方英文原版，无需还原。");
        return Ok(markers.version.unwrap_or_default());
    }

    let app_ver = markers
        .version
        .ok_or_else(|| "无法解析当前 app.asar 版本号，已安全中止还原".to_string())?;

    let Some((clean_bak, bak_ver)) = find_clean_backup(&resources_dir, Some(&app_ver)) else {
        return Err(format!(
            "未在 {} 找到与 v{app_ver} 匹配的纯净官方备份（app.asar.bak）。请下载对应版本官方安装包覆盖安装以恢复原版。",
            resources_dir.display()
        ));
    };

    if is_antigravity_running() {
        log_cb("info", "正在关闭运行中的 Antigravity 及语言服务器进程...");
        stop_antigravity_processes()?;
    }

    let tmp_restore = resources_dir.join(format!("app.asar.temp.restore.{}", std::process::id()));
    fs::copy(&clean_bak, &tmp_restore).map_err(|e| format!("复制原版备份失败: {e}"))?;
    let bak_sha = sha256_file_hex(&clean_bak)?;
    let tmp_sha = sha256_file_hex(&tmp_restore)?;
    if bak_sha != tmp_sha {
        let _ = fs::remove_file(&tmp_restore);
        return Err("还原校验失败：SHA-256 不一致".to_string());
    }

    let restored_ver = read_package_version(&tmp_restore)?;
    if restored_ver != app_ver {
        let _ = fs::remove_file(&tmp_restore);
        return Err("还原校验失败：备份版本不匹配".to_string());
    }

    replace_file_safely(&tmp_restore, &asar_path)?;
    log_cb(
        "success",
        &format!(
            "已从 {} (v{bak_ver}) 安全还原官方英文原版！SHA-256: {bak_sha}",
            clean_bak.file_name().unwrap_or_default().to_string_lossy()
        ),
    );

    if auto_launch {
        log_cb("info", "正在重新启动 Antigravity...");
        launch_antigravity(app_dir)?;
    }

    Ok(bak_ver)
}

pub fn run_verify_cli(
    src_asar: &Path,
    out_asar: &Path,
    mode_str: &str,
    report_path: Option<&Path>,
) -> Result<(), String> {
    let bundle = PatchBundle::load()?;
    let mode = match mode_str {
        "enhancer" | "enhancer_only" => PatchMode::EnhancerOnly,
        _ => PatchMode::Full,
    };

    let mut logs: Vec<String> = Vec::new();
    let stats = apply_ops_to_asar(src_asar, out_asar, &bundle, mode, |level, msg| {
        logs.push(format!("[{level}] {msg}"));
    })?;

    let markers = inspect_asar(out_asar)?;
    let report = serde_json::json!({
        "bundleVersion": bundle.version,
        "mode": mode_str,
        "outputVersion": markers.version,
        "hasLocalization": markers.has_localization,
        "hasPromptEnhancer": markers.has_prompt_enhancer,
        "stats": stats,
        "logs": logs,
    });

    if let Some(rp) = report_path {
        let pretty =
            serde_json::to_string_pretty(&report).map_err(|e| format!("序列化报告失败: {e}"))?;
        fs::write(rp, pretty).map_err(|e| format!("写入验证报告失败: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_replacement_is_idempotent_and_crlf_safe() {
        let input = "line1\r\nlabel: 'Reconnect',\r\nline3\r\n";
        let r1 = apply_text_replacement(input, "label: 'Reconnect',", "label: '重新连接',");
        let ReplaceOutcome::Replaced(out1) = r1 else {
            panic!("expected replaced");
        };
        assert!(out1.contains("label: '重新连接',"));
        let r2 = apply_text_replacement(&out1, "label: 'Reconnect',", "label: '重新连接',");
        assert_eq!(r2, ReplaceOutcome::Already);

        // Superset replacement idempotency
        let sup_in = "foo('bar')";
        let s1 = apply_text_replacement(sup_in, "foo('bar')", "wrap(foo('bar'))");
        let ReplaceOutcome::Replaced(sup_out) = s1 else {
            panic!("expected superset replace");
        };
        let s2 = apply_text_replacement(&sup_out, "foo('bar')", "wrap(foo('bar'))");
        assert_eq!(s2, ReplaceOutcome::Already);
    }

    #[test]
    fn inject_or_update_preserves_trailing_tail() {
        let src = "const a = 1;\r\n// START\nold();\n// END\n\nconst tail = 2;\n";
        let out = inject_or_update_block(src, "// START\nnewCode();\n// END", "// START", Some("// END"));
        assert!(!out.contains('\r'));
        assert!(out.contains("const a = 1;"));
        assert!(out.contains("newCode();"));
        assert!(!out.contains("old();"));
        assert!(out.contains("const tail = 2;"));
    }
}
