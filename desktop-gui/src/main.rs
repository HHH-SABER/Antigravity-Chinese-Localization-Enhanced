#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod asar;
mod bundle;
mod patcher;
mod process;
mod relay;
mod rules;

use bundle::PatchBundle;
use patcher::{check_client_status, install_patch, restore_official, run_verify_cli, PatchMode};
use process::{default_app_dir, open_folder, pick_folder_dialog};
use relay::{
    check_relay_status_in, install_or_update_relay_in, relay_data_dir, relay_plugin_dir,
    uninstall_relay_in,
};
use rules::{get_rules_status_in, install_rules_in, restore_rules_in, user_home_dir};
use serde::Deserialize;
use serde_json::{json, Value};
use std::env;
use std::path::PathBuf;
use std::sync::Arc;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

const INDEX_HTML: &str = include_str!("ui/index.html");

#[derive(Debug)]
enum UserEvent {
    Log {
        level: String,
        message: String,
    },
    Result {
        id: u64,
        ok: bool,
        data: Value,
        error: Option<String>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IpcRequest {
    id: u64,
    action: String,
    #[serde(default)]
    app_dir: String,
    #[serde(default)]
    auto_launch: bool,
    #[serde(default)]
    relay_mode: String,
    #[serde(default)]
    target_kind: String,
}

fn webview2_data_dir() -> PathBuf {
    if let Ok(local) = env::var("LOCALAPPDATA") {
        if !local.trim().is_empty() {
            return PathBuf::from(local)
                .join("AntigravityCnToolbox")
                .join("WebView2");
        }
    }
    env::temp_dir()
        .join("AntigravityCnToolbox")
        .join("WebView2")
}

fn resolve_app_dir(raw: &str) -> PathBuf {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        default_app_dir()
    } else {
        PathBuf::from(trimmed)
    }
}

fn collect_snapshot(app_dir: &PathBuf, bundle: &PatchBundle) -> Result<Value, String> {
    let client = check_client_status(app_dir, bundle);
    let home = user_home_dir()?;
    let rules_st = get_rules_status_in(&home, &bundle.agents_md);
    Ok(json!({
        "targetVersion": bundle.version,
        "compatibleVersions": bundle.compatible_versions,
        "supportedDisplay": bundle.supported_versions_display(),
        "client": client,
        "rules": rules_st,
        "relay": check_relay_status_in(&home),
        "agentsMd": bundle.agents_md,
    }))
}

fn emit_log(proxy: &EventLoopProxy<UserEvent>, level: &str, msg: &str) {
    let _ = proxy.send_event(UserEvent::Log {
        level: level.to_string(),
        message: msg.to_string(),
    });
}

fn execute_action(
    req: &IpcRequest,
    bundle: &PatchBundle,
    proxy: &EventLoopProxy<UserEvent>,
) -> Result<Value, String> {
    let action = req.action.as_str();
    let app_dir = resolve_app_dir(&req.app_dir);

    match action {
        "status" => collect_snapshot(&app_dir, bundle),
        "pick_dir" => match pick_folder_dialog(&app_dir.display().to_string())? {
            Some(chosen) => Ok(Value::String(chosen)),
            None => Ok(Value::Null),
        },
        "open_dir" => {
            open_folder(&app_dir)?;
            Ok(Value::Bool(true))
        }
        "install_full" => {
            emit_log(proxy, "info", "开始执行一键全量汉化与提示词增强...");
            let stats = install_patch(
                &app_dir,
                bundle,
                PatchMode::Full,
                req.auto_launch,
                |lvl, msg| emit_log(proxy, lvl, msg),
            )?;
            emit_log(
                proxy,
                "success",
                &format!(
                    "全量汉化与增强完成：修改 {} 个文件，替换 {} 处文案，注入 {} 处模块。",
                    stats.modified_files, stats.replaced_count, stats.injected_count
                ),
            );
            collect_snapshot(&app_dir, bundle)
        }
        "install_enhancer" => {
            emit_log(proxy, "info", "开始执行仅安装提示词增强与思考过程翻译...");
            let stats = install_patch(
                &app_dir,
                bundle,
                PatchMode::EnhancerOnly,
                req.auto_launch,
                |lvl, msg| emit_log(proxy, lvl, msg),
            )?;
            emit_log(
                proxy,
                "success",
                &format!(
                    "增强插件安装完成：修改 {} 个文件，注入 {} 处模块。",
                    stats.modified_files, stats.injected_count
                ),
            );
            collect_snapshot(&app_dir, bundle)
        }
        "restore_official" => {
            emit_log(proxy, "info", "开始还原官方英文原版...");
            let ver = restore_official(&app_dir, req.auto_launch, |lvl, msg| {
                emit_log(proxy, lvl, msg)
            })?;
            emit_log(
                proxy,
                "success",
                &format!("官方英文原版还原成功 (v{ver})。"),
            );
            collect_snapshot(&app_dir, bundle)
        }
        "install_rules" => {
            let home = user_home_dir()?;
            let res = install_rules_in(&home, &bundle.agents_md)?;
            match res.status.as_str() {
                "unchanged" => emit_log(
                    proxy,
                    "info",
                    &format!("全局规则已是最新，无需重复写入: {}", res.target_path),
                ),
                "updated" => {
                    if let Some(bak) = &res.backup_path {
                        emit_log(proxy, "info", &format!("已备份旧规则到: {bak}"));
                    }
                    emit_log(
                        proxy,
                        "success",
                        &format!("已更新全局规则 AGENTS.md: {}", res.target_path),
                    );
                }
                _ => emit_log(
                    proxy,
                    "success",
                    &format!("已安装全局规则 AGENTS.md: {}", res.target_path),
                ),
            }
            if let Some(legacy) = res.legacy_warning {
                emit_log(
                    proxy,
                    "warn",
                    &format!("提示：检测到旧路径同时存在 {legacy}，建议按需清理或合并。"),
                );
            }
            collect_snapshot(&app_dir, bundle)
        }
        "restore_rules" => {
            let home = user_home_dir()?;
            let res = restore_rules_in(&home)?;
            emit_log(
                proxy,
                "success",
                &format!(
                    "已从备份 {} 还原 AGENTS.md。",
                    res.backup_path.unwrap_or_default()
                ),
            );
            collect_snapshot(&app_dir, bundle)
        }
        "install_relay" => {
            emit_log(proxy, "info", "开始安装/更新 mcp-cli-relay 插件...");
            let home = user_home_dir()?;
            let res = install_or_update_relay_in(&home, &req.relay_mode, |lvl, msg| {
                emit_log(proxy, lvl, msg)
            })?;
            if let Some(bak) = &res.backup_path {
                emit_log(proxy, "info", &format!("原 mcp_config.json 已备份到: {bak}"));
            }
            emit_log(
                proxy,
                "success",
                &format!(
                    "mcp-cli-relay {} 成功（版本: {}，模式: {}，保留原有配置: {}）。",
                    if res.status == "updated" {
                        "更新"
                    } else {
                        "安装"
                    },
                    res.installed_version.clone().unwrap_or_default(),
                    res.effective_mode,
                    if res.config_preserved { "是" } else { "否" }
                ),
            );
            emit_log(
                proxy,
                "warn",
                "重要提示：安装/更新后，请在 Antigravity 插件页刷新，或重启 Antigravity 使改动生效。",
            );
            collect_snapshot(&app_dir, bundle)
        }
        "uninstall_relay" => {
            let home = user_home_dir()?;
            let removed = uninstall_relay_in(&home)?;
            emit_log(
                proxy,
                "success",
                &format!(
                    "已卸载 mcp-cli-relay 插件（{removed}）。已保留 ~/.local-cli-bridge 个人余额与配置。"
                ),
            );
            emit_log(
                proxy,
                "warn",
                "重要提示：卸载后，请在 Antigravity 插件页刷新，或重启 Antigravity 使改动生效。",
            );
            collect_snapshot(&app_dir, bundle)
        }
        "open_relay_dir" => {
            let home = user_home_dir()?;
            let target = if req.target_kind.as_str() == "data" {
                relay_data_dir(&home)
            } else {
                relay_plugin_dir(&home)
            };
            open_folder(&target)?;
            Ok(Value::Bool(true))
        }
        other => Err(format!("未知操作: {other}")),
    }
}

fn handle_request(
    req: IpcRequest,
    bundle: Arc<PatchBundle>,
    proxy: EventLoopProxy<UserEvent>,
) {
    let id = req.id;
    let outcome = execute_action(&req, &bundle, &proxy);

    match outcome {
        Ok(data) => {
            let _ = proxy.send_event(UserEvent::Result {
                id,
                ok: true,
                data,
                error: None,
            });
        }
        Err(err) => {
            let _ = proxy.send_event(UserEvent::Result {
                id,
                ok: false,
                data: Value::Null,
                error: Some(err),
            });
        }
    }
}

fn maybe_handle_cli_args() -> Option<i32> {
    let args: Vec<String> = env::args().collect();
    if args.len() >= 2 && args[1] == "--verify-patch" {
        if args.len() < 4 {
            eprintln!("Usage: --verify-patch <src_asar> <out_asar> [full|enhancer] [report_json]");
            return Some(2);
        }
        let src = PathBuf::from(&args[2]);
        let out = PathBuf::from(&args[3]);
        let mode = args.get(4).map(|s| s.as_str()).unwrap_or("full");
        let report = args.get(5).map(PathBuf::from);
        return match run_verify_cli(&src, &out, mode, report.as_deref()) {
            Ok(()) => Some(0),
            Err(e) => {
                if let Some(rp) = report {
                    let _ = std::fs::write(
                        rp,
                        serde_json::to_string_pretty(&json!({ "error": e })).unwrap_or_default(),
                    );
                }
                eprintln!("{e}");
                Some(1)
            }
        };
    }
    None
}

fn main() {
    if let Some(code) = maybe_handle_cli_args() {
        std::process::exit(code);
    }

    let bundle = Arc::new(PatchBundle::load().expect("无法加载内置补丁清单"));
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title(format!(
            "Antigravity 汉化与增强工具箱 v{}",
            bundle.version
        ))
        .with_inner_size(LogicalSize::new(940.0, 800.0))
        .with_min_inner_size(LogicalSize::new(780.0, 640.0))
        .build(&event_loop)
        .expect("创建主窗口失败");

    let mut web_context = WebContext::new(Some(webview2_data_dir()));
    let bundle_for_ipc = Arc::clone(&bundle);
    let proxy_for_ipc = proxy.clone();

    let webview = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_html(INDEX_HTML)
        .with_ipc_handler(move |req| {
            let body = req.body();
            let parsed: Result<IpcRequest, _> = serde_json::from_str(body);
            match parsed {
                Ok(ipc_req) => {
                    let b = Arc::clone(&bundle_for_ipc);
                    let p = proxy_for_ipc.clone();
                    std::thread::spawn(move || handle_request(ipc_req, b, p));
                }
                Err(e) => {
                    let _ = proxy_for_ipc.send_event(UserEvent::Log {
                        level: "error".to_string(),
                        message: format!("IPC 请求解析失败: {e}"),
                    });
                }
            }
        })
        .build(&window)
        .expect("初始化 WebView2 界面失败（请确认系统已安装 Microsoft Edge WebView2 Runtime）");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *control_flow = ControlFlow::Exit,
            Event::UserEvent(user_event) => match user_event {
                UserEvent::Log { level, message } => {
                    let js = format!(
                        "window.__agyOnLog && window.__agyOnLog({}, {});",
                        serde_json::to_string(&level).unwrap_or_else(|_| "\"info\"".into()),
                        serde_json::to_string(&message).unwrap_or_else(|_| "\"\"".into())
                    );
                    let _ = webview.evaluate_script(&js);
                }
                UserEvent::Result {
                    id,
                    ok,
                    data,
                    error,
                } => {
                    let payload = json!({
                        "id": id,
                        "ok": ok,
                        "data": data,
                        "error": error,
                    });
                    let js = format!("window.__agyOnResult && window.__agyOnResult({payload});");
                    let _ = webview.evaluate_script(&js);
                }
            },
            _ => {}
        }
    });
}
