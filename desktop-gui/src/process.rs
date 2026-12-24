use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn default_app_dir() -> PathBuf {
    if let Ok(local) = env::var("LOCALAPPDATA") {
        let candidate = PathBuf::from(local).join("Programs").join("antigravity");
        if candidate.exists() {
            return candidate;
        }
        return candidate;
    }
    if let Ok(profile) = env::var("USERPROFILE") {
        return PathBuf::from(profile)
            .join("AppData")
            .join("Local")
            .join("Programs")
            .join("antigravity");
    }
    PathBuf::from("C:\\Programs\\antigravity")
}

pub fn resolve_resources_dir(app_dir: &Path) -> PathBuf {
    let lower = app_dir.join("resources");
    let upper = app_dir.join("Resources");
    if lower.exists() {
        lower
    } else if upper.exists() {
        upper
    } else {
        lower
    }
}

pub fn is_antigravity_running() -> bool {
    let Ok(output) = hidden_command("tasklist")
        .args(["/FI", "IMAGENAME eq Antigravity.exe", "/NH"])
        .output()
    else {
        return false;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    text.to_ascii_lowercase().contains("antigravity.exe")
}

pub fn stop_antigravity_processes() -> Result<(), String> {
    for image in ["Antigravity.exe", "language_server.exe"] {
        let _ = hidden_command("taskkill")
            .args(["/F", "/T", "/IM", image])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    for _ in 0..25 {
        if !is_antigravity_running() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }

    if is_antigravity_running() {
        Err("Antigravity 进程未能完全退出，请手动关闭后重试".to_string())
    } else {
        Ok(())
    }
}

pub fn launch_antigravity(app_dir: &Path) -> Result<(), String> {
    let exe = app_dir.join("Antigravity.exe");
    if !exe.exists() {
        return Err(format!("未找到客户端可执行文件: {}", exe.display()));
    }
    Command::new(&exe)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("启动 Antigravity 失败: {e}"))?;
    Ok(())
}

pub fn open_folder(dir: &Path) -> Result<(), String> {
    let target = if dir.exists() {
        dir.to_path_buf()
    } else if let Some(parent) = dir.parent() {
        parent.to_path_buf()
    } else {
        return Err("目录不存在".to_string());
    };
    Command::new("explorer.exe")
        .arg(target)
        .spawn()
        .map_err(|e| format!("打开文件夹失败: {e}"))?;
    Ok(())
}

pub fn pick_folder_dialog(initial_dir: &str) -> Result<Option<String>, String> {
    let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '请选择 Google Antigravity 安装目录（包含 Antigravity.exe 或 resources 的文件夹）'
$dlg.ShowNewFolderButton = $false
if ($env:AGY_INIT_DIR -and (Test-Path -LiteralPath $env:AGY_INIT_DIR)) {
  $dlg.SelectedPath = $env:AGY_INIT_DIR
}
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.SelectedPath
}
"#;

    let output = hidden_command("powershell.exe")
        .env("AGY_INIT_DIR", initial_dir)
        .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
        .map_err(|e| format!("打开目录选择窗口失败: {e}"))?;

    if !output.status.success() {
        return Ok(None);
    }
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}
