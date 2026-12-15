use flate2::read::GzDecoder;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;

const PATCH_BUNDLE_GZ: &[u8] = include_bytes!("../generated/patch-bundle.json.gz");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchBundle {
    #[allow(dead_code)]
    pub schema_version: u32,
    pub version: String,
    #[allow(dead_code)]
    pub release_version: String,
    #[serde(default)]
    pub compatible_versions: Vec<String>,
    pub payloads: HashMap<String, String>,
    pub full_ops: Vec<PatchOp>,
    pub enhancer_only_ops: Vec<PatchOp>,
    pub agents_md: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum PatchOp {
    #[serde(rename_all = "camelCase")]
    Replace {
        file: String,
        target: String,
        replacement: String,
        #[serde(default)]
        require_contains: Option<String>,
        #[serde(default)]
        before_marker: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Inject {
        file: String,
        start_marker: String,
        end_marker: Option<String>,
        payload_key: String,
        #[serde(default)]
        desc: String,
    },
    #[serde(rename_all = "camelCase")]
    InjectInline {
        file: String,
        start_marker: String,
        end_marker: Option<String>,
        content: String,
        #[serde(default)]
        desc: String,
    },
}

impl PatchBundle {
    pub fn load() -> Result<Self, String> {
        let mut decoder = GzDecoder::new(PATCH_BUNDLE_GZ);
        let mut json_str = String::new();
        decoder
            .read_to_string(&mut json_str)
            .map_err(|e| format!("解压内置补丁清单失败: {e}"))?;
        serde_json::from_str(&json_str).map_err(|e| format!("解析内置补丁清单 JSON 失败: {e}"))
    }

    pub fn supports_version(&self, ver: &str) -> bool {
        self.version == ver || self.compatible_versions.iter().any(|v| v == ver)
    }

    pub fn supported_versions_display(&self) -> String {
        if self.compatible_versions.is_empty() {
            format!("v{}", self.version)
        } else {
            self.compatible_versions
                .iter()
                .map(|v| format!("v{v}"))
                .collect::<Vec<_>>()
                .join(" / ")
        }
    }
}
