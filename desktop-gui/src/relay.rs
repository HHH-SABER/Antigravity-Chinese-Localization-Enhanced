use crate::process::hidden_command;
use chrono::Local;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

pub const RELAY_REPO_URL: &str = "https://github.com/HHH-SABER/mcp-cli-relay";
pub const RELAY_GIT_URL: &str = "https://github.com/HHH-SABER/mcp-cli-relay.git";
pub const RELAY_ZIP_URL: &str =
    "https://github.com/HHH-SABER/mcp-cli-relay/archive/refs/heads/main.zip";
pub const RELAY_TARGET_VERSION: &str = "0.8.2";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvCheckItem {
    pub name: String,
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    pub installed: bool,
    pub installed_version: Option<String>,
    pub target_version: String,
    pub plugin_dir: String,
    pub data_dir: String,
    pub has_mcp_config: bool,
    pub has_user_data: bool,
    pub current_mode: Option<String>,
    pub configured_command: Option<String>,
    pub recommended_mode: String,
    pub has_python: bool,
    pub python_ok: bool,
    pub python_path: Option<String>,
    pub python_version: Option<String>,
    pub has_uvx: bool,
    pub uv_version: Option<String>,
    pub has_git: bool,
    pub git_version: Option<String>,
    pub preflight_ok: bool,
    pub checks: Vec<EnvCheckItem>,
    pub guidance: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayActionResult {
    pub status: String,
    pub installed_version: Option<String>,
    pub effective_mode: String,
    pub config_preserved: bool,
    pub backup_path: Option<String>,
    pub plugin_dir: String,
}

pub fn relay_plugin_dir(home: &Path) -> PathBuf {
    home.join(".gemini")
        .join("config")
        .join("plugins")
        .join("mcp-cli-relay")
}

pub fn relay_data_dir(home: &Path) -> PathBuf {
    home.join(".local-cli-bridge")
}

fn mode_from_command(command: &str) -> &'static str {
    if command.to_ascii_lowercase().contains("uvx") {
        "uvx"
    } else {
        "python"
    }
}

fn read_json(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_json_pretty(path: &Path, value: &Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(value)
        .map_err(|e| format!("序列化 JSON 失败: {e}"))?;
    fs::write(path, text).map_err(|e| format!("写入 {} 失败: {e}", path.display()))
}

fn read_plugin_version(plugin_dir: &Path) -> Option<String> {
    read_json(&plugin_dir.join("plugin.json"))
        .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(str::to_string))
}

pub fn parse_python_version(raw: &str) -> Option<(String, bool)> {
    let rest = raw.trim().strip_prefix("Python ")?;
    let ver = rest.split_whitespace().next()?;
    let mut parts = ver.split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next()?.parse().ok()?;
    let ok = major > 3 || (major == 3 && minor >= 10);
    Some((ver.to_string(), ok))
}

struct PythonDetection {
    has_python: bool,
    python_ok: bool,
    python_path: Option<String>,
    python_version: Option<String>,
}

fn probe_python_candidate(exe: &str) -> Option<(String, bool)> {
    let out = hidden_command(exe).arg("--version").output().ok()?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    parse_python_version(&text)
}

fn detect_python() -> PythonDetection {
    let mut fallback_old: Option<(String, String)> = None;

    if let Ok(out) = hidden_command("where.exe").arg("python").output() {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let cand = line.trim().trim_matches('"');
            if cand.is_empty() || cand.to_ascii_lowercase().contains("windowsapps") {
                continue;
            }
            if let Some((ver, ok)) = probe_python_candidate(cand) {
                if ok {
                    return PythonDetection {
                        has_python: true,
                        python_ok: true,
                        python_path: Some(cand.to_string()),
                        python_version: Some(ver),
                    };
                } else if fallback_old.is_none() {
                    fallback_old = Some((cand.to_string(), ver));
                }
            }
        }
    }

    if let Some((path, ver)) = fallback_old {
        return PythonDetection {
            has_python: true,
            python_ok: false,
            python_path: Some(path),
            python_version: Some(ver),
        };
    }

    if let Ok(out) = hidden_command("py")
        .args(["-3", "-c", "import sys; print(sys.executable)"])
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(exe) = text.lines().map(str::trim).find(|l| !l.is_empty()) {
                if let Some((ver, ok)) = probe_python_candidate(exe) {
                    return PythonDetection {
                        has_python: true,
                        python_ok: ok,
                        python_path: Some(exe.to_string()),
                        python_version: Some(ver),
                    };
                }
            }
        }
    }

    PythonDetection {
        has_python: false,
        python_ok: false,
        python_path: None,
        python_version: None,
    }
}

fn detect_uvx() -> (bool, Option<String>) {
    if let Ok(out) = hidden_command("uvx").arg("--version").output() {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let detail = if text.is_empty() {
                "uvx 可用".to_string()
            } else {
                text
            };
            return (true, Some(detail));
        }
    }
    (false, None)
}

fn detect_git() -> (bool, Option<String>) {
    if let Ok(out) = hidden_command("git").arg("--version").output() {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (true, Some(text));
        }
    }
    (false, None)
}

pub fn check_relay_status_in(home: &Path) -> RelayStatus {
    let plugin_dir = relay_plugin_dir(home);
    let data_dir = relay_data_dir(home);
    let installed = plugin_dir.join("plugin.json").is_file() || plugin_dir.is_dir();
    let installed_version = read_plugin_version(&plugin_dir);

    let mcp_path = plugin_dir.join("mcp_config.json");
    let has_mcp_config = mcp_path.is_file();
    let (current_mode, configured_command) = if let Some(cfg) = read_json(&mcp_path) {
        let cmd = cfg
            .pointer("/mcpServers/relay/command")
            .and_then(|c| c.as_str())
            .map(str::to_string);
        let mode = cmd
            .as_deref()
            .map(|c| mode_from_command(c).to_string());
        (mode, cmd)
    } else {
        (None, None)
    };

    let has_user_data =
        data_dir.join("bridge.config.json").exists() || data_dir.join("quotas.json").exists();

    let py = detect_python();
    let (has_uvx, uv_version) = detect_uvx();
    let (has_git, git_version) = detect_git();

    let preflight_ok = has_uvx || py.python_ok;
    let recommended_mode = if installed && current_mode.is_some() {
        current_mode.clone().unwrap_or_default()
    } else if has_uvx && has_git {
        "uvx".to_string()
    } else if py.python_ok {
        "python".to_string()
    } else {
        "uvx".to_string()
    };

    let py_check = if py.python_ok {
        EnvCheckItem {
            name: "Python".to_string(),
            status: "ok".to_string(),
            detail: format!(
                "Python {} ({})",
                py.python_version.clone().unwrap_or_default(),
                py.python_path.clone().unwrap_or_default()
            ),
        }
    } else if py.has_python {
        EnvCheckItem {
            name: "Python".to_string(),
            status: "warn".to_string(),
            detail: format!(
                "检测到 Python {}，版本低于 3.10",
                py.python_version.clone().unwrap_or_default()
            ),
        }
    } else {
        EnvCheckItem {
            name: "Python".to_string(),
            status: "missing".to_string(),
            detail: "未检测到 Python".to_string(),
        }
    };

    let uv_check = if has_uvx {
        EnvCheckItem {
            name: "uvx".to_string(),
            status: "ok".to_string(),
            detail: uv_version.clone().unwrap_or_else(|| "uvx 可用".to_string()),
        }
    } else {
        EnvCheckItem {
            name: "uvx".to_string(),
            status: "missing".to_string(),
            detail: "未检测到 uvx（uvx 模式所需）".to_string(),
        }
    };

    let git_check = if has_git {
        EnvCheckItem {
            name: "Git".to_string(),
            status: "ok".to_string(),
            detail: git_version.clone().unwrap_or_else(|| "Git 可用".to_string()),
        }
    } else {
        EnvCheckItem {
            name: "Git".to_string(),
            status: "warn".to_string(),
            detail: "未检测到 Git（不影响 Python 模式与 ZIP 安装）".to_string(),
        }
    };

    let mut guidance = Vec::new();
    if !has_uvx && !py.python_ok {
        guidance.push(
            "当前未检测到可用的 uvx 或 Python 3.10+。推荐安装 uv（内置 uvx），请在 PowerShell 执行：powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\"，安装后重启本工具箱。"
                .to_string(),
        );
        if py.has_python {
            guidance.push(
                "检测到本机 Python 版本低于 3.10，请升级安装 Python 3.10+（安装时务必勾选 Add Python to PATH）。"
                    .to_string(),
            );
        } else {
            guidance.push(
                "也可以安装 Python 3.10+（安装时务必勾选 Add Python to PATH），完成后重新打开本工具箱。"
                    .to_string(),
            );
        }
    } else if py.has_python && !py.python_ok {
        guidance.push(
            "检测到本机 Python 版本低于 3.10：使用「本机 Python」模式请升级 Python 3.10+（勾选 Add Python to PATH），或直接选用 uvx 模式。"
                .to_string(),
        );
    }

    if !has_git {
        guidance.push(format!(
            "缺少 Git：uvx 模式建议执行 winget install Git.Git 安装 Git，或直接选用「本机 Python」模式由工具箱自动走 ZIP 源码包安装（{RELAY_REPO_URL}）。"
        ));
    }

    RelayStatus {
        installed,
        installed_version,
        target_version: RELAY_TARGET_VERSION.to_string(),
        plugin_dir: plugin_dir.display().to_string(),
        data_dir: data_dir.display().to_string(),
        has_mcp_config,
        has_user_data,
        current_mode,
        configured_command,
        recommended_mode,
        has_python: py.has_python,
        python_ok: py.python_ok,
        python_path: py.python_path,
        python_version: py.python_version,
        has_uvx,
        uv_version,
        has_git,
        git_version,
        preflight_ok,
        checks: vec![py_check, uv_check, git_check],
        guidance,
    }
}

fn default_uvx_args(has_git: bool) -> Value {
    json!([
        "--from",
        if has_git { RELAY_GIT_URL } else { RELAY_ZIP_URL },
        "local-cli-bridge"
    ])
}

fn python_exe_or_default(python_path: Option<&str>) -> String {
    python_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("python")
        .to_string()
}

fn relay_entry_mut(root: &mut Value) -> Result<&mut Map<String, Value>, String> {
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "MCP 配置根节点不是 JSON 对象".to_string())?;
    if !obj.get("mcpServers").map(|v| v.is_object()).unwrap_or(false) {
        obj.insert("mcpServers".to_string(), json!({}));
    }
    let servers_obj = obj
        .get_mut("mcpServers")
        .and_then(|v| v.as_object_mut())
        .ok_or_else(|| "mcpServers 字段不是对象".to_string())?;
    if !servers_obj
        .get("relay")
        .map(|v| v.is_object())
        .unwrap_or(false)
    {
        servers_obj.insert("relay".to_string(), json!({}));
    }
    servers_obj
        .get_mut("relay")
        .and_then(|v| v.as_object_mut())
        .ok_or_else(|| "mcpServers.relay 字段不是对象".to_string())
}

pub fn sync_mcp_config(
    plugin_dir: &Path,
    template_path: &Path,
    effective_mode: &str,
    requested_mode: &str,
    python_path: Option<&str>,
    has_git: bool,
) -> Result<(bool, Option<String>), String> {
    let target = plugin_dir.join("mcp_config.json");

    if target.is_file() {
        let raw = fs::read_to_string(&target)
            .map_err(|e| format!("读取现有 mcp_config.json 失败: {e}"))?;
        let mut cfg: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("解析现有 mcp_config.json 失败: {e}"))?;
        let current_mode = cfg
            .pointer("/mcpServers/relay/command")
            .and_then(|c| c.as_str())
            .map(mode_from_command)
            .unwrap_or("python");

        if requested_mode == "auto" || current_mode == effective_mode {
            return Ok((true, None));
        }

        let backup = plugin_dir.join(format!(
            "mcp_config.json.bak.{}",
            Local::now().format("%Y%m%d-%H%M%S")
        ));
        fs::copy(&target, &backup).map_err(|e| {
            format!(
                "备份 mcp_config.json 到 {} 失败: {e}",
                backup.display()
            )
        })?;

        let entry = relay_entry_mut(&mut cfg)?;
        if effective_mode == "python" {
            entry.insert(
                "command".to_string(),
                Value::String(python_exe_or_default(python_path)),
            );
            entry.insert("args".to_string(), json!(["-m", "local_cli_bridge"]));
        } else {
            entry.insert("command".to_string(), Value::String("uvx".to_string()));
            entry.insert("args".to_string(), default_uvx_args(has_git));
        }

        write_json_pretty(&target, &cfg)?;
        return Ok((true, Some(backup.display().to_string())));
    }

    let raw = fs::read_to_string(template_path)
        .map_err(|e| format!("读取模板 {} 失败: {e}", template_path.display()))?;
    let mut cfg: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("解析模板 mcp_config.json 失败: {e}"))?;

    let entry = relay_entry_mut(&mut cfg)?;
    if effective_mode == "python" {
        entry.insert(
            "command".to_string(),
            Value::String(python_exe_or_default(python_path)),
        );
        entry.insert("args".to_string(), json!(["-m", "local_cli_bridge"]));
    } else if effective_mode == "uvx" && !has_git {
        let mut replaced = false;
        if let Some(args) = entry.get_mut("args").and_then(|a| a.as_array_mut()) {
            for item in args.iter_mut() {
                if let Some(s) = item.as_str() {
                    if s.starts_with("git+") || s.contains("git+https://") {
                        *item = Value::String(RELAY_ZIP_URL.to_string());
                        replaced = true;
                    }
                }
            }
        }
        if !replaced {
            entry.insert("args".to_string(), default_uvx_args(false));
        }
    }

    write_json_pretty(&target, &cfg)?;
    Ok((false, None))
}

fn copy_dir_recursive(src: &Path, dst: &Path, is_top: bool) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录 {} 失败: {e}", dst.display()))?;
    let entries =
        fs::read_dir(src).map_err(|e| format!("读取目录 {} 失败: {e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("遍历目录项失败: {e}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if path.is_dir() {
            if name == "__pycache__" || (is_top && name == ".git") {
                continue;
            }
            copy_dir_recursive(&path, &dst.join(&name), false)?;
        } else {
            if name.ends_with(".pyc") {
                continue;
            }
            if is_top && (name == "mcp_config.json" || name == "hooks.json") {
                continue;
            }
            let dest_file = dst.join(&name);
            fs::copy(&path, &dest_file).map_err(|e| {
                format!(
                    "复制 {} 到 {} 失败: {e}",
                    path.display(),
                    dest_file.display()
                )
            })?;
        }
    }
    Ok(())
}

fn copy_plugin_tree(src: &Path, dst: &Path) -> Result<(), String> {
    copy_dir_recursive(src, dst, true)
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn tail_text(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        return trimmed.to_string();
    }
    trimmed
        .chars()
        .skip(count - max_chars)
        .collect::<String>()
}

fn ps_quote(path: &Path) -> String {
    format!("'{}'", path.display().to_string().replace('\'', "''"))
}

fn find_plugin_source(repo_root: &Path) -> PathBuf {
    if repo_root.join("plugin.json").exists() || repo_root.join("mcp_config.json").exists() {
        return repo_root.to_path_buf();
    }
    if let Ok(rd) = fs::read_dir(repo_root) {
        for entry in rd.filter_map(|e| e.ok()) {
            let p = entry.path();
            if p.is_dir()
                && (p.join("plugin.json").exists() || p.join("mcp_config.json").exists())
            {
                return p;
            }
        }
    }
    repo_root.to_path_buf()
}

pub fn install_or_update_relay_in<F>(
    home: &Path,
    requested_mode: &str,
    mut emit_log: F,
) -> Result<RelayActionResult, String>
where
    F: FnMut(&str, &str),
{
    let requested = if requested_mode.trim().is_empty() {
        "auto"
    } else {
        requested_mode.trim()
    };
    if !matches!(requested, "auto" | "uvx" | "python") {
        return Err(format!(
            "不支持的安装模式: {requested}（可选 auto / uvx / python）"
        ));
    }

    let st = check_relay_status_in(home);
    let effective_mode = match requested {
        "python" => {
            if !st.python_ok {
                return Err(
                    "本机 Python 模式要求 Python 3.10+。请升级 Python 并勾选 Add Python to PATH，或在 PowerShell 执行 powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\" 安装 uv 后改用 uvx 模式。"
                        .to_string(),
                );
            }
            "python".to_string()
        }
        "uvx" => {
            if !st.has_uvx {
                return Err(
                    "未检测到 uvx。请先在 PowerShell 执行 powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\" 安装 uv，重启工具箱后再试；或改用「本机 Python」模式。"
                        .to_string(),
                );
            }
            "uvx".to_string()
        }
        _ => {
            if !st.preflight_ok {
                return Err(
                    "环境预检未通过：未检测到可用的 uvx 或 Python 3.10+。请安装 uv（PowerShell 执行 powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\"）或 Python 3.10+（勾选 Add Python to PATH），重启工具箱后重试。"
                        .to_string(),
                );
            }
            st.recommended_mode.clone()
        }
    };

    emit_log(
        "info",
        &format!("目标安装模式: {requested}，本次生效模式: {effective_mode}"),
    );

    let temp_root = env::temp_dir().join(format!(
        "agy-relay-{}",
        Local::now().format("%Y%m%d%H%M%S%3f")
    ));
    fs::create_dir_all(&temp_root)
        .map_err(|e| format!("创建临时目录 {} 失败: {e}", temp_root.display()))?;
    let _guard = TempDirGuard(temp_root.clone());

    let repo_dir = temp_root.join("repo");
    let repo_root: PathBuf = if st.has_git {
        emit_log("info", "正在通过 git clone 拉取 mcp-cli-relay 仓库...");
        let out = hidden_command("git")
            .args(["clone", "--depth", "1", RELAY_GIT_URL])
            .arg(&repo_dir)
            .output()
            .map_err(|e| format!("执行 git clone 失败: {e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!(
                "git clone 拉取仓库失败：{}",
                tail_text(&stderr, 1500)
            ));
        }
        repo_dir.clone()
    } else {
        emit_log("info", "未检测到 Git，改用 ZIP 源码包下载安装...");
        let zip_path = temp_root.join("repo.zip");
        let extract_dir = temp_root.join("extract");
        fs::create_dir_all(&extract_dir)
            .map_err(|e| format!("创建解压目录失败: {e}"))?;
        let script = format!(
            "Invoke-WebRequest -UseBasicParsing -Uri {} -OutFile {}; Expand-Archive -LiteralPath {} -DestinationPath {} -Force",
            ps_quote(Path::new(RELAY_ZIP_URL)),
            ps_quote(&zip_path),
            ps_quote(&zip_path),
            ps_quote(&extract_dir)
        );
        let out = hidden_command("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command"])
            .arg(&script)
            .output()
            .map_err(|e| format!("调用 PowerShell 下载 ZIP 失败: {e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            return Err(format!(
                "下载或解压 ZIP 源码包失败：{}",
                tail_text(&format!("{stderr}\n{stdout}"), 1500)
            ));
        }
        let main_dir = extract_dir.join("mcp-cli-relay-main");
        if main_dir.is_dir() {
            main_dir
        } else {
            let found = fs::read_dir(&extract_dir)
                .map_err(|e| format!("读取解压目录失败: {e}"))?
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .find(|p| p.is_dir());
            found.ok_or_else(|| "ZIP 解压后未找到 mcp-cli-relay 源码目录".to_string())?
        }
    };

    if effective_mode == "python" {
        let py = st
            .python_path
            .clone()
            .unwrap_or_else(|| "python".to_string());
        emit_log(
            "info",
            &format!("正在使用 {py} 安装/升级 local-cli-bridge Python 包..."),
        );
        let pip_out = hidden_command(&py)
            .arg("-m")
            .arg("pip")
            .args(["install", "--upgrade", "--no-warn-script-location"])
            .arg(&repo_root)
            .output()
            .map_err(|e| format!("执行 pip install 失败: {e}"))?;
        let pip_stdout = String::from_utf8_lossy(&pip_out.stdout);
        for line in pip_stdout.lines().filter(|l| !l.trim().is_empty()).take(20) {
            emit_log("info", &format!("[pip] {line}"));
        }
        if !pip_out.status.success() {
            let stderr = String::from_utf8_lossy(&pip_out.stderr);
            return Err(format!(
                "pip 安装 local-cli-bridge 失败：{}",
                tail_text(&format!("{stderr}\n{pip_stdout}"), 1500)
            ));
        }

        let verify = hidden_command(&py)
            .args([
                "-c",
                "import local_cli_bridge; print(local_cli_bridge.__version__)",
            ])
            .output()
            .map_err(|e| format!("校验 local_cli_bridge 安装失败: {e}"))?;
        if !verify.status.success() {
            let stderr = String::from_utf8_lossy(&verify.stderr);
            return Err(format!(
                "校验 local_cli_bridge 模块失败：{}",
                tail_text(&stderr, 1000)
            ));
        }
        let pkg_ver = String::from_utf8_lossy(&verify.stdout).trim().to_string();
        emit_log(
            "success",
            &format!("local_cli_bridge Python 包校验通过（版本: {pkg_ver}）。"),
        );
    }

    let plugin_dir = relay_plugin_dir(home);
    fs::create_dir_all(&plugin_dir)
        .map_err(|e| format!("创建插件目录 {} 失败: {e}", plugin_dir.display()))?;

    let src_plugin = find_plugin_source(&repo_root);
    emit_log(
        "info",
        &format!("正在同步插件文件到 {} ...", plugin_dir.display()),
    );
    copy_plugin_tree(&src_plugin, &plugin_dir)?;

    let template_path = src_plugin.join("mcp_config.json");
    let fallback_template = temp_root.join("mcp_config.template.json");
    let template_to_use = if template_path.is_file() {
        template_path
    } else {
        write_json_pretty(
            &fallback_template,
            &json!({
                "mcpServers": {
                    "relay": {
                        "command": "uvx",
                        "args": default_uvx_args(st.has_git)
                    }
                }
            }),
        )?;
        fallback_template
    };

    let (config_preserved, backup_path) = sync_mcp_config(
        &plugin_dir,
        &template_to_use,
        &effective_mode,
        requested,
        st.python_path.as_deref(),
        st.has_git,
    )?;

    if let Some(bak) = &backup_path {
        emit_log("info", &format!("原 MCP 配置已备份到: {bak}"));
    }

    let hooks_dst = plugin_dir.join("hooks.json");
    let hooks_src = src_plugin.join("hooks.json");
    if !hooks_dst.exists() && hooks_src.is_file() {
        fs::copy(&hooks_src, &hooks_dst)
            .map_err(|e| format!("复制 hooks.json 失败: {e}"))?;
    }

    let installed_version = read_plugin_version(&plugin_dir);
    emit_log(
        "success",
        &format!(
            "mcp-cli-relay 插件文件同步完成（版本 {}，模式 {effective_mode}）。个人余额与配置目录未改动。",
            installed_version
                .clone()
                .unwrap_or_else(|| "未知".to_string())
        ),
    );

    Ok(RelayActionResult {
        status: if st.installed { "updated" } else { "installed" }.to_string(),
        installed_version,
        effective_mode,
        config_preserved,
        backup_path,
        plugin_dir: plugin_dir.display().to_string(),
    })
}

pub fn uninstall_relay_in(home: &Path) -> Result<String, String> {
    let dir = relay_plugin_dir(home);
    if !dir.exists() {
        return Err("插件尚未安装".to_string());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("删除插件目录 {} 失败: {e}", dir.display()))?;
    Ok(dir.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "relay-test-{}-{}-{}",
            tag,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_template() -> Value {
        json!({
            "mcpServers": {
                "relay": {
                    "command": "uvx",
                    "args": ["--from", format!("git+{RELAY_GIT_URL}"), "local-cli-bridge"],
                    "env": { "BRIDGE_HOME": "keep-me" },
                    "disabled": false
                }
            }
        })
    }

    #[test]
    fn parse_python_version_checks_310_threshold() {
        assert_eq!(
            parse_python_version("Python 3.14.2"),
            Some(("3.14.2".to_string(), true))
        );
        assert_eq!(
            parse_python_version("Python 3.10.0\r\n"),
            Some(("3.10.0".to_string(), true))
        );
        assert_eq!(
            parse_python_version("Python 3.9.13"),
            Some(("3.9.13".to_string(), false))
        );
        assert_eq!(parse_python_version("3.12.1"), None);
        assert_eq!(parse_python_version("python 3.12.1"), None);
        assert_eq!(parse_python_version("Python x.y"), None);
        assert_eq!(parse_python_version(""), None);
    }

    #[test]
    fn sync_mcp_config_preserves_existing_on_update() {
        let dir = make_test_dir("preserve");
        let plugin_dir = dir.join("plugin");
        fs::create_dir_all(&plugin_dir).unwrap();
        let cfg_path = plugin_dir.join("mcp_config.json");
        let original = serde_json::to_string_pretty(&sample_template()).unwrap();
        fs::write(&cfg_path, &original).unwrap();

        let tpl_path = dir.join("template.json");
        write_json_pretty(&tpl_path, &json!({"other": true})).unwrap();

        // auto 模式即使推荐 python 也不改写
        let (preserved, bak) = sync_mcp_config(
            &plugin_dir,
            &tpl_path,
            "python",
            "auto",
            Some("C:\\py\\python.exe"),
            true,
        )
        .unwrap();
        assert!(preserved);
        assert!(bak.is_none());
        assert_eq!(fs::read_to_string(&cfg_path).unwrap(), original);

        // 显式模式但当前模式一致也不改写
        let (preserved, bak) =
            sync_mcp_config(&plugin_dir, &tpl_path, "uvx", "uvx", None, true).unwrap();
        assert!(preserved);
        assert!(bak.is_none());
        assert_eq!(fs::read_to_string(&cfg_path).unwrap(), original);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_mcp_config_preserves_env_when_switching_mode() {
        let dir = make_test_dir("switch");
        let plugin_dir = dir.join("plugin");
        fs::create_dir_all(&plugin_dir).unwrap();
        let cfg_path = plugin_dir.join("mcp_config.json");

        let mut custom = sample_template();
        custom["mcpServers"]["relay"]["disabled"] = json!(true);
        custom["mcpServers"]["relay"]["customField"] = json!("abc");
        let original = serde_json::to_string_pretty(&custom).unwrap();
        fs::write(&cfg_path, &original).unwrap();

        let tpl = dir.join("tpl.json");
        write_json_pretty(&tpl, &sample_template()).unwrap();

        let (preserved, bak) = sync_mcp_config(
            &plugin_dir,
            &tpl,
            "python",
            "python",
            Some("C:\\Python312\\python.exe"),
            true,
        )
        .unwrap();
        assert!(preserved);
        let bak_path = bak.expect("应生成备份文件");
        assert!(Path::new(&bak_path).is_file());
        assert_eq!(fs::read_to_string(&bak_path).unwrap(), original);

        let updated = read_json(&cfg_path).unwrap();
        let entry = &updated["mcpServers"]["relay"];
        assert_eq!(entry["command"], json!("C:\\Python312\\python.exe"));
        assert_eq!(entry["args"], json!(["-m", "local_cli_bridge"]));
        assert_eq!(entry["env"], json!({"BRIDGE_HOME": "keep-me"}));
        assert_eq!(entry["disabled"], json!(true));
        assert_eq!(entry["customField"], json!("abc"));

        // 再切回 uvx 且 has_git=false 时使用 ZIP URL
        let (preserved2, bak2) =
            sync_mcp_config(&plugin_dir, &tpl, "uvx", "uvx", None, false).unwrap();
        assert!(preserved2);
        assert!(bak2.is_some());
        let updated2 = read_json(&cfg_path).unwrap();
        let entry2 = &updated2["mcpServers"]["relay"];
        assert_eq!(entry2["command"], json!("uvx"));
        assert_eq!(
            entry2["args"],
            json!(["--from", RELAY_ZIP_URL, "local-cli-bridge"])
        );
        assert_eq!(entry2["env"], json!({"BRIDGE_HOME": "keep-me"}));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_mcp_config_fresh_install_python_mode() {
        let dir = make_test_dir("fresh");
        let plugin_dir = dir.join("plugin");
        fs::create_dir_all(&plugin_dir).unwrap();
        let tpl_path = dir.join("template.json");
        write_json_pretty(&tpl_path, &sample_template()).unwrap();

        let (preserved, bak) = sync_mcp_config(
            &plugin_dir,
            &tpl_path,
            "python",
            "python",
            Some("D:\\Tools\\Python\\python.exe"),
            false,
        )
        .unwrap();
        assert!(!preserved);
        assert!(bak.is_none());

        let written = read_json(&plugin_dir.join("mcp_config.json")).unwrap();
        let entry = &written["mcpServers"]["relay"];
        assert_eq!(entry["command"], json!("D:\\Tools\\Python\\python.exe"));
        assert_eq!(entry["args"], json!(["-m", "local_cli_bridge"]));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn uninstall_keeps_user_data_dir() {
        let home = make_test_dir("uninstall");
        let plugin_dir = relay_plugin_dir(&home);
        let data_dir = relay_data_dir(&home);
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::write(plugin_dir.join("plugin.json"), r#"{"version":"0.8.2"}"#).unwrap();
        fs::create_dir_all(&data_dir).unwrap();
        fs::write(data_dir.join("bridge.config.json"), "{}").unwrap();
        fs::write(data_dir.join("quotas.json"), "{}").unwrap();

        let removed = uninstall_relay_in(&home).unwrap();
        assert_eq!(removed, plugin_dir.display().to_string());
        assert!(!plugin_dir.exists());
        assert!(data_dir.is_dir());
        assert!(data_dir.join("bridge.config.json").is_file());
        assert!(data_dir.join("quotas.json").is_file());

        let second = uninstall_relay_in(&home);
        assert!(second.is_err());

        let _ = fs::remove_dir_all(&home);
    }
}
