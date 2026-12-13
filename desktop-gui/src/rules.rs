use chrono::Local;
use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesStatus {
    pub status: String,
    pub target_path: String,
    pub legacy_warning: Option<String>,
    pub backup_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesActionResult {
    pub status: String,
    pub target_path: String,
    pub backup_path: Option<String>,
    pub legacy_warning: Option<String>,
}

fn normalize_lf(input: &str) -> String {
    input.replace("\r\n", "\n").replace('\r', "\n")
}

pub fn user_home_dir() -> Result<PathBuf, String> {
    if let Ok(profile) = env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return Ok(PathBuf::from(profile));
        }
    }
    if let Ok(home) = env::var("HOME") {
        if !home.trim().is_empty() {
            return Ok(PathBuf::from(home));
        }
    }
    Err("无法确定当前用户主目录".to_string())
}

fn config_paths(home: &Path) -> (PathBuf, PathBuf, PathBuf) {
    let gemini = home.join(".gemini");
    let config = gemini.join("config");
    let target = config.join("AGENTS.md");
    let legacy = gemini.join("AGENTS.md");
    (config, target, legacy)
}

fn list_backups(config_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(config_dir) else {
        return Vec::new();
    };
    let mut list: Vec<(std::time::SystemTime, String, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.starts_with("AGENTS.md.bak.") {
                return None;
            }
            let path = e.path();
            if !path.is_file() {
                return None;
            }
            let mtime = e
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            Some((mtime, name, path))
        })
        .collect();

    list.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    list.into_iter().map(|(_, _, p)| p).collect()
}

pub fn get_rules_status_in(home: &Path, desired_content: &str) -> RulesStatus {
    let (config_dir, target, legacy) = config_paths(home);
    let legacy_warning = if legacy.exists() {
        Some(legacy.display().to_string())
    } else {
        None
    };
    let backup_count = list_backups(&config_dir).len();

    let status = if target.exists() {
        match fs::read_to_string(&target) {
            Ok(cur) if normalize_lf(&cur) == normalize_lf(desired_content) => {
                "installed_latest".to_string()
            }
            Ok(_) => "installed_custom".to_string(),
            Err(_) => "installed_custom".to_string(),
        }
    } else {
        "not_installed".to_string()
    };

    RulesStatus {
        status,
        target_path: target.display().to_string(),
        legacy_warning,
        backup_count,
    }
}

pub fn install_rules_in(home: &Path, desired_content: &str) -> Result<RulesActionResult, String> {
    let (config_dir, target, legacy) = config_paths(home);
    let desired = normalize_lf(desired_content);
    let legacy_warning = if legacy.exists() {
        Some(legacy.display().to_string())
    } else {
        None
    };

    if target.exists() {
        if let Ok(cur) = fs::read_to_string(&target) {
            if normalize_lf(&cur) == desired {
                return Ok(RulesActionResult {
                    status: "unchanged".to_string(),
                    target_path: target.display().to_string(),
                    backup_path: None,
                    legacy_warning,
                });
            }
        }
    }

    fs::create_dir_all(&config_dir).map_err(|e| format!("创建规则目录失败: {e}"))?;
    let mut backup_path = None;
    let existed = target.exists();
    if existed {
        let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
        let bak = config_dir.join(format!("AGENTS.md.bak.{stamp}"));
        fs::copy(&target, &bak).map_err(|e| format!("备份原有 AGENTS.md 失败: {e}"))?;
        backup_path = Some(bak.display().to_string());
    }

    fs::write(&target, desired.as_bytes()).map_err(|e| format!("写入 AGENTS.md 失败: {e}"))?;

    Ok(RulesActionResult {
        status: if existed {
            "updated".to_string()
        } else {
            "installed".to_string()
        },
        target_path: target.display().to_string(),
        backup_path,
        legacy_warning,
    })
}

pub fn restore_rules_in(home: &Path) -> Result<RulesActionResult, String> {
    let (config_dir, target, legacy) = config_paths(home);
    let backups = list_backups(&config_dir);
    let Some(latest) = backups.first() else {
        return Err(format!(
            "未在 {} 找到任何 AGENTS.md.bak.* 备份文件",
            config_dir.display()
        ));
    };

    fs::copy(latest, &target).map_err(|e| format!("从备份还原 AGENTS.md 失败: {e}"))?;
    Ok(RulesActionResult {
        status: "restored".to_string(),
        target_path: target.display().to_string(),
        backup_path: Some(latest.display().to_string()),
        legacy_warning: if legacy.exists() {
            Some(legacy.display().to_string())
        } else {
            None
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn install_backup_and_restore_rules() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let home = std::env::temp_dir().join(format!("agy-rules-rust-test-{nanos}"));
        fs::create_dir_all(&home).unwrap();

        let desired = "# Rules\nAlways reply in Simplified Chinese.\n";
        assert_eq!(get_rules_status_in(&home, desired).status, "not_installed");

        let r1 = install_rules_in(&home, desired).unwrap();
        assert_eq!(r1.status, "installed");
        assert!(r1.backup_path.is_none());
        assert_eq!(get_rules_status_in(&home, desired).status, "installed_latest");

        let r2 = install_rules_in(&home, desired).unwrap();
        assert_eq!(r2.status, "unchanged");

        let custom = "# Custom\nOld rule.\n";
        let (_, target, _) = config_paths(&home);
        fs::write(&target, custom).unwrap();
        assert_eq!(get_rules_status_in(&home, desired).status, "installed_custom");

        let r3 = install_rules_in(&home, desired).unwrap();
        assert_eq!(r3.status, "updated");
        let bak = r3.backup_path.expect("backup created");
        assert_eq!(fs::read_to_string(&bak).unwrap(), custom);

        let r4 = restore_rules_in(&home).unwrap();
        assert_eq!(r4.status, "restored");
        assert_eq!(fs::read_to_string(&target).unwrap(), custom);

        let _ = fs::remove_dir_all(&home);
    }
}
