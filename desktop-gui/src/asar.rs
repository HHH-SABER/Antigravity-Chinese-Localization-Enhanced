use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

const MAX_HEADER_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PACKAGE_BYTES: usize = 1024 * 1024;
const BLOCK_SIZE: usize = 4 * 1024 * 1024;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

pub const DOM_ENGINE_MARKER: &str = "Antigravity 2.0 Chinese Localization Engine";
pub const PROMPT_ENHANCER_UI_MARKER: &str = "// Antigravity Prompt Enhancer UI Start";
pub const PROMPT_ENHANCER_IPC_MARKER: &str = "// Antigravity Prompt Enhancer IPC Start";

#[derive(Debug, Clone)]
pub struct AsarHeader {
    pub header_size: u64,
    pub tree: Value,
}

#[derive(Debug, Clone)]
pub struct AsarEntryRef {
    pub unpacked: bool,
    pub size: u64,
    pub position: u64,
}

#[derive(Debug, Clone, Default)]
pub struct AsarMarkers {
    pub version: Option<String>,
    pub has_localization: bool,
    pub has_prompt_enhancer: bool,
}

pub fn is_reparse_or_symlink(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn read_u32_le(buf: &[u8]) -> u32 {
    u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]])
}

pub fn read_asar_header(file: &mut File, archive_size: u64) -> Result<AsarHeader, String> {
    if archive_size < 16 {
        return Err("ASAR 文件过小，格式无效".to_string());
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|e| format!("定位 ASAR 头失败: {e}"))?;
    let mut prefix = [0u8; 8];
    file.read_exact(&mut prefix)
        .map_err(|e| format!("读取 ASAR 前缀失败: {e}"))?;

    let size_pickle = read_u32_le(&prefix[0..4]);
    let header_size = read_u32_le(&prefix[4..8]) as u64;
    if size_pickle != 4
        || header_size < 8
        || header_size > MAX_HEADER_BYTES
        || header_size % 4 != 0
        || header_size > archive_size - 8
    {
        return Err("ASAR Pickle 头尺寸非法".to_string());
    }

    let mut header_buf = vec![0u8; header_size as usize];
    file.read_exact(&mut header_buf)
        .map_err(|e| format!("读取 ASAR 头体失败: {e}"))?;

    let payload_size = read_u32_le(&header_buf[0..4]) as u64;
    let json_size = read_u32_le(&header_buf[4..8]) as usize;
    let aligned = 8 + json_size.div_ceil(4) * 4;
    if payload_size != header_size - 4
        || json_size == 0
        || json_size > (header_size as usize) - 8
        || aligned != header_size as usize
    {
        return Err("ASAR JSON 长度校验失败".to_string());
    }

    let json_str = std::str::from_utf8(&header_buf[8..8 + json_size])
        .map_err(|e| format!("ASAR 头 UTF-8 解码失败: {e}"))?;
    let tree: Value =
        serde_json::from_str(json_str).map_err(|e| format!("ASAR 头 JSON 解析失败: {e}"))?;
    if !tree.get("files").map(|v| v.is_object()).unwrap_or(false) {
        return Err("ASAR 头缺少 files 对象".to_string());
    }

    Ok(AsarHeader { header_size, tree })
}

pub fn resolve_entry(
    tree: &Value,
    rel_path: &str,
    header_size: u64,
    archive_size: u64,
) -> Option<AsarEntryRef> {
    let mut node = tree;
    let segments: Vec<&str> = rel_path.split('/').filter(|s| !s.is_empty()).collect();
    if segments.is_empty() {
        return None;
    }
    for (idx, seg) in segments.iter().enumerate() {
        let files = node.get("files")?.as_object()?;
        node = files.get(*seg)?;
        if idx + 1 < segments.len() && !node.get("files").map(|v| v.is_object()).unwrap_or(false) {
            return None;
        }
    }
    if node.get("link").is_some() || node.get("files").is_some() {
        return None;
    }
    let size = node.get("size")?.as_u64()?;
    let unpacked = node
        .get("unpacked")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if unpacked {
        return Some(AsarEntryRef {
            unpacked: true,
            size,
            position: 0,
        });
    }
    let offset_str = node.get("offset")?.as_str()?;
    let offset: u64 = offset_str.parse().ok()?;
    let data_base = 8u64.checked_add(header_size)?;
    let position = data_base.checked_add(offset)?;
    if position.checked_add(size)? > archive_size {
        return None;
    }
    Some(AsarEntryRef {
        unpacked: false,
        size,
        position,
    })
}

pub fn read_entry_bytes(
    file: &mut File,
    asar_path: &Path,
    entry: &AsarEntryRef,
    rel_path: &str,
) -> Result<Vec<u8>, String> {
    if entry.unpacked {
        let unpacked_dir = Path::new(&format!("{}.unpacked", asar_path.display())).to_path_buf();
        let target = rel_path
            .split('/')
            .fold(unpacked_dir, |acc, seg| acc.join(seg));
        return fs::read(&target).map_err(|e| format!("读取 unpacked 文件 {} 失败: {e}", target.display()));
    }
    let mut buf = vec![0u8; entry.size as usize];
    file.seek(SeekFrom::Start(entry.position))
        .map_err(|e| format!("定位 ASAR 条目 {} 失败: {e}", rel_path))?;
    file.read_exact(&mut buf)
        .map_err(|e| format!("读取 ASAR 条目 {} 失败: {e}", rel_path))?;
    Ok(buf)
}

pub fn read_package_version(asar_path: &Path) -> Result<String, String> {
    if is_reparse_or_symlink(asar_path) {
        return Err("拒绝读取符号链接或重解析点 ASAR".to_string());
    }
    let mut file = File::open(asar_path).map_err(|e| format!("打开 ASAR 失败: {e}"))?;
    let archive_size = file
        .metadata()
        .map_err(|e| format!("读取 ASAR 元数据失败: {e}"))?
        .len();
    let header = read_asar_header(&mut file, archive_size)?;
    let entry = resolve_entry(&header.tree, "package.json", header.header_size, archive_size)
        .ok_or_else(|| "ASAR 内缺少 package.json".to_string())?;
    if entry.size == 0 || entry.size as usize > MAX_PACKAGE_BYTES {
        return Err("package.json 大小异常".to_string());
    }
    let bytes = read_entry_bytes(&mut file, asar_path, &entry, "package.json")?;
    let meta: Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("解析 package.json 失败: {e}"))?;
    let ver = meta
        .get("version")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(|| "package.json 中缺少合法 version 字段".to_string())?;
    Ok(ver)
}

pub fn inspect_asar(asar_path: &Path) -> Result<AsarMarkers, String> {
    if is_reparse_or_symlink(asar_path) {
        return Err("拒绝读取符号链接或重解析点 ASAR".to_string());
    }
    let mut file = File::open(asar_path).map_err(|e| format!("打开 ASAR 失败: {e}"))?;
    let archive_size = file
        .metadata()
        .map_err(|e| format!("读取 ASAR 元数据失败: {e}"))?
        .len();
    let header = read_asar_header(&mut file, archive_size)?;

    let mut out = AsarMarkers::default();
    if let Some(pkg_entry) =
        resolve_entry(&header.tree, "package.json", header.header_size, archive_size)
    {
        if pkg_entry.size > 0 && (pkg_entry.size as usize) <= MAX_PACKAGE_BYTES {
            if let Ok(bytes) = read_entry_bytes(&mut file, asar_path, &pkg_entry, "package.json") {
                if let Ok(meta) = serde_json::from_slice::<Value>(&bytes) {
                    if let Some(v) = meta.get("version").and_then(|v| v.as_str()) {
                        let t = v.trim();
                        if !t.is_empty() && t.len() <= 128 {
                            out.version = Some(t.to_string());
                        }
                    }
                }
            }
        }
    }

    if let Some(preload_entry) =
        resolve_entry(&header.tree, "dist/preload.js", header.header_size, archive_size)
    {
        if let Ok(bytes) = read_entry_bytes(&mut file, asar_path, &preload_entry, "dist/preload.js") {
            let text = String::from_utf8_lossy(&bytes);
            out.has_localization = text.contains(DOM_ENGINE_MARKER);
            out.has_prompt_enhancer = text.contains(PROMPT_ENHANCER_UI_MARKER);
        }
    }
    if !out.has_prompt_enhancer {
        if let Some(ipc_entry) = resolve_entry(
            &header.tree,
            "dist/ipcHandlers.js",
            header.header_size,
            archive_size,
        ) {
            if let Ok(bytes) =
                read_entry_bytes(&mut file, asar_path, &ipc_entry, "dist/ipcHandlers.js")
            {
                let text = String::from_utf8_lossy(&bytes);
                if text.contains(PROMPT_ENHANCER_IPC_MARKER) {
                    out.has_prompt_enhancer = true;
                }
            }
        }
    }

    Ok(out)
}

pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("读取文件校验 SHA-256 失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("读取文件失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn compute_integrity(data: &[u8]) -> Value {
    let total_hash = hex::encode(Sha256::digest(data));
    let blocks: Vec<Value> = if data.is_empty() {
        vec![Value::String(total_hash.clone())]
    } else {
        data.chunks(BLOCK_SIZE)
            .map(|chunk| Value::String(hex::encode(Sha256::digest(chunk))))
            .collect()
    };

    let mut map = Map::new();
    map.insert("algorithm".to_string(), Value::String("SHA256".to_string()));
    map.insert("hash".to_string(), Value::String(total_hash));
    map.insert(
        "blockSize".to_string(),
        Value::Number(serde_json::Number::from(BLOCK_SIZE as u64)),
    );
    map.insert("blocks".to_string(), Value::Array(blocks));
    Value::Object(map)
}

struct PlannedChunk {
    rel_path: String,
    src_position: Option<u64>,
    size: u64,
}

fn rewrite_tree_and_collect_chunks(
    node: &Value,
    prefix: &str,
    orig_header_size: u64,
    orig_archive_size: u64,
    modified: &HashMap<String, Vec<u8>>,
    next_offset: &mut u64,
    chunks: &mut Vec<PlannedChunk>,
) -> Result<Value, String> {
    let obj = node
        .as_object()
        .ok_or_else(|| format!("ASAR 节点格式无效: {prefix}"))?;
    let files_obj = obj
        .get("files")
        .and_then(|v| v.as_object())
        .ok_or_else(|| format!("ASAR 目录节点缺少 files: {prefix}"))?;

    let mut new_files = Map::new();
    for (name, child) in files_obj {
        let child_path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let child_obj = child
            .as_object()
            .ok_or_else(|| format!("ASAR 子项格式无效: {child_path}"))?;

        if child_obj.contains_key("files") {
            let sub = rewrite_tree_and_collect_chunks(
                child,
                &child_path,
                orig_header_size,
                orig_archive_size,
                modified,
                next_offset,
                chunks,
            )?;
            new_files.insert(name.clone(), sub);
            continue;
        }

        let mut updated = child_obj.clone();
        let is_link = updated.contains_key("link");
        let is_unpacked = updated
            .get("unpacked")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if is_link || is_unpacked {
            new_files.insert(name.clone(), Value::Object(updated));
            continue;
        }

        if let Some(new_bytes) = modified.get(&child_path) {
            let new_size = new_bytes.len() as u64;
            updated.insert(
                "size".to_string(),
                Value::Number(serde_json::Number::from(new_size)),
            );
            updated.insert("offset".to_string(), Value::String(next_offset.to_string()));
            updated.insert("integrity".to_string(), compute_integrity(new_bytes));
            *next_offset = next_offset
                .checked_add(new_size)
                .ok_or_else(|| "ASAR 偏移量溢出".to_string())?;
            chunks.push(PlannedChunk {
                rel_path: child_path,
                src_position: None,
                size: new_size,
            });
        } else {
            let orig_size = updated
                .get("size")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| format!("ASAR 条目缺少 size: {child_path}"))?;
            let orig_offset_str = updated
                .get("offset")
                .and_then(|v| v.as_str())
                .ok_or_else(|| format!("ASAR 条目缺少 offset: {child_path}"))?;
            let orig_offset: u64 = orig_offset_str
                .parse()
                .map_err(|_| format!("ASAR 条目 offset 非法: {child_path}"))?;
            let orig_pos = 8u64
                .checked_add(orig_header_size)
                .and_then(|b| b.checked_add(orig_offset))
                .ok_or_else(|| "ASAR 原始偏移量溢出".to_string())?;
            if orig_pos.checked_add(orig_size).unwrap_or(u64::MAX) > orig_archive_size {
                return Err(format!("ASAR 条目超出文件末尾: {child_path}"));
            }

            updated.insert("offset".to_string(), Value::String(next_offset.to_string()));
            *next_offset = next_offset
                .checked_add(orig_size)
                .ok_or_else(|| "ASAR 偏移量溢出".to_string())?;
            chunks.push(PlannedChunk {
                rel_path: child_path,
                src_position: Some(orig_pos),
                size: orig_size,
            });
        }

        new_files.insert(name.clone(), Value::Object(updated));
    }

    let mut out_obj = obj.clone();
    out_obj.insert("files".to_string(), Value::Object(new_files));
    Ok(Value::Object(out_obj))
}

pub fn repack_asar(
    src_asar_path: &Path,
    dst_tmp_path: &Path,
    modified: &HashMap<String, Vec<u8>>,
) -> Result<(), String> {
    if is_reparse_or_symlink(src_asar_path) {
        return Err("拒绝读取符号链接或重解析点 ASAR".to_string());
    }
    let mut src_file = File::open(src_asar_path).map_err(|e| format!("打开源 ASAR 失败: {e}"))?;
    let orig_archive_size = src_file
        .metadata()
        .map_err(|e| format!("获取源 ASAR 大小失败: {e}"))?
        .len();
    let orig_header = read_asar_header(&mut src_file, orig_archive_size)?;

    let mut next_offset: u64 = 0;
    let mut chunks: Vec<PlannedChunk> = Vec::new();
    let new_tree = rewrite_tree_and_collect_chunks(
        &orig_header.tree,
        "",
        orig_header.header_size,
        orig_archive_size,
        modified,
        &mut next_offset,
        &mut chunks,
    )?;

    let json_bytes =
        serde_json::to_vec(&new_tree).map_err(|e| format!("序列化新 ASAR 头失败: {e}"))?;
    let json_size = json_bytes.len();
    let aligned_json_size = json_size.div_ceil(4) * 4;
    let padding = aligned_json_size - json_size;
    let header_size = 8 + aligned_json_size;
    let payload_size = header_size - 4;

    let out_file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(dst_tmp_path)
        .map_err(|e| format!("创建临时 ASAR 文件失败: {e}"))?;
    let mut writer = BufWriter::with_capacity(512 * 1024, out_file);

    writer
        .write_all(&4u32.to_le_bytes())
        .map_err(|e| format!("写入 ASAR Pickle 头失败: {e}"))?;
    writer
        .write_all(&(header_size as u32).to_le_bytes())
        .map_err(|e| format!("写入 ASAR header_size 失败: {e}"))?;
    writer
        .write_all(&(payload_size as u32).to_le_bytes())
        .map_err(|e| format!("写入 ASAR payload_size 失败: {e}"))?;
    writer
        .write_all(&(json_size as u32).to_le_bytes())
        .map_err(|e| format!("写入 ASAR json_size 失败: {e}"))?;
    writer
        .write_all(&json_bytes)
        .map_err(|e| format!("写入 ASAR JSON 头失败: {e}"))?;
    if padding > 0 {
        writer
            .write_all(&vec![0u8; padding])
            .map_err(|e| format!("写入 ASAR 对齐填充失败: {e}"))?;
    }

    let mut copy_buf = vec![0u8; 256 * 1024];
    for chunk in chunks {
        match chunk.src_position {
            None => {
                let bytes = modified
                    .get(&chunk.rel_path)
                    .ok_or_else(|| format!("缺少修改后的字节流: {}", chunk.rel_path))?;
                writer
                    .write_all(bytes)
                    .map_err(|e| format!("写入修改条目 {} 失败: {e}", chunk.rel_path))?;
            }
            Some(pos) => {
                if chunk.size == 0 {
                    continue;
                }
                src_file
                    .seek(SeekFrom::Start(pos))
                    .map_err(|e| format!("定位原始条目 {} 失败: {e}", chunk.rel_path))?;
                let mut remaining = chunk.size;
                while remaining > 0 {
                    let to_read = remaining.min(copy_buf.len() as u64) as usize;
                    src_file
                        .read_exact(&mut copy_buf[..to_read])
                        .map_err(|e| format!("读取原始条目 {} 失败: {e}", chunk.rel_path))?;
                    writer
                        .write_all(&copy_buf[..to_read])
                        .map_err(|e| format!("写入原始条目 {} 失败: {e}", chunk.rel_path))?;
                    remaining -= to_read as u64;
                }
            }
        }
    }

    writer.flush().map_err(|e| format!("刷新临时 ASAR 缓冲失败: {e}"))?;
    writer
        .into_inner()
        .map_err(|e| format!("提交临时 ASAR 失败: {e}"))?
        .sync_all()
        .map_err(|e| format!("同步临时 ASAR 到磁盘失败: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("agy-asar-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn build_synthetic_asar(path: &Path, files: &[(&str, &[u8])]) {
        let mut root_files = Map::new();
        let mut dist_files = Map::new();
        let mut data = Vec::new();
        let mut offset = 0usize;

        for (name, bytes) in files {
            let mut meta = Map::new();
            meta.insert("size".to_string(), Value::Number((bytes.len() as u64).into()));
            meta.insert("offset".to_string(), Value::String(offset.to_string()));
            meta.insert("integrity".to_string(), compute_integrity(bytes));
            data.extend_from_slice(bytes);
            offset += bytes.len();

            if let Some(sub) = name.strip_prefix("dist/") {
                dist_files.insert(sub.to_string(), Value::Object(meta));
            } else {
                root_files.insert((*name).to_string(), Value::Object(meta));
            }
        }

        if !dist_files.is_empty() {
            let mut dist_dir = Map::new();
            dist_dir.insert("files".to_string(), Value::Object(dist_files));
            root_files.insert("dist".to_string(), Value::Object(dist_dir));
        }

        let mut unpacked_meta = Map::new();
        unpacked_meta.insert("size".to_string(), Value::Number(12u64.into()));
        unpacked_meta.insert("unpacked".to_string(), Value::Bool(true));
        root_files.insert("icon.ico".to_string(), Value::Object(unpacked_meta));

        let mut tree = Map::new();
        tree.insert("files".to_string(), Value::Object(root_files));
        let json_bytes = serde_json::to_vec(&Value::Object(tree)).unwrap();
        let aligned = json_bytes.len().div_ceil(4) * 4;
        let header_size = 8 + aligned;
        let payload_size = header_size - 4;

        let mut f = File::create(path).unwrap();
        f.write_all(&4u32.to_le_bytes()).unwrap();
        f.write_all(&(header_size as u32).to_le_bytes()).unwrap();
        f.write_all(&(payload_size as u32).to_le_bytes()).unwrap();
        f.write_all(&(json_bytes.len() as u32).to_le_bytes()).unwrap();
        f.write_all(&json_bytes).unwrap();
        if aligned > json_bytes.len() {
            f.write_all(&vec![0u8; aligned - json_bytes.len()]).unwrap();
        }
        f.write_all(&data).unwrap();
    }

    #[test]
    fn read_and_repack_preserves_integrity_and_unpacked() {
        let dir = make_temp_dir("repack");
        let src = dir.join("app.asar");
        let dst = dir.join("out.asar");

        let pkg_bytes = br#"{"name":"antigravity","version":"2.40.0"}"#;
        let preload_bytes = b"console.log('hello');";
        let untouched_bytes = b"export const untouched = 42;";
        build_synthetic_asar(
            &src,
            &[
                ("package.json", pkg_bytes),
                ("dist/preload.js", preload_bytes),
                ("dist/other.js", untouched_bytes),
            ],
        );

        assert_eq!(read_package_version(&src).unwrap(), "2.40.0");

        let mut modified = HashMap::new();
        let new_preload = b"console.log('localized');\n// Antigravity 2.0 Chinese Localization Engine\n";
        modified.insert("dist/preload.js".to_string(), new_preload.to_vec());

        repack_asar(&src, &dst, &modified).unwrap();

        let markers = inspect_asar(&dst).unwrap();
        assert_eq!(markers.version.as_deref(), Some("2.40.0"));
        assert!(markers.has_localization);
        assert!(!markers.has_prompt_enhancer);

        let mut f = File::open(&dst).unwrap();
        let sz = f.metadata().unwrap().len();
        let h = read_asar_header(&mut f, sz).unwrap();
        let e_other = resolve_entry(&h.tree, "dist/other.js", h.header_size, sz).unwrap();
        assert_eq!(
            read_entry_bytes(&mut f, &dst, &e_other, "dist/other.js").unwrap(),
            untouched_bytes
        );
        let e_preload = resolve_entry(&h.tree, "dist/preload.js", h.header_size, sz).unwrap();
        assert_eq!(
            read_entry_bytes(&mut f, &dst, &e_preload, "dist/preload.js").unwrap(),
            new_preload
        );

        let icon = h
            .tree
            .get("files")
            .unwrap()
            .get("icon.ico")
            .unwrap()
            .get("unpacked")
            .unwrap()
            .as_bool();
        assert_eq!(icon, Some(true));

        let _ = fs::remove_dir_all(&dir);
    }
}
