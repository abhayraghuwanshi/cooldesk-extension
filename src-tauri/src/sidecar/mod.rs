// Sidecar Server Module
// Rust replacement for Node.js sidecar

pub mod data;
pub mod storage;
pub mod sync;
pub mod server;
pub mod handlers;
pub mod llm;
#[cfg(feature = "llm")]
pub mod llm_v2;
pub mod feedback;
pub mod llm_v3;
pub mod sampler;
pub mod sites;
pub mod cooldesk;
pub mod local_servers;
pub mod mcp;
pub mod mcp_guide;
pub mod browser_history;

pub use server::start_server;
