# Morning Calendar CLI (`morning-cal`)

晨光日程的命令行与 MCP 工具，零第三方依赖，支持本地存储与云端同步。

## 快速开始

### 安装

需要先安装 **Node.js 18+**（建议 LTS 版本）。

```bash
npm install -g github:RenkyDafei/morning-cal-cli

# 验证安装成功
morning-cal --help
morning-cal --version
```

## 登录认证

```bash
# 引导打开网页版登录并获取令牌
morning-cal auth login

# 写入云端令牌（可选 --refresh 启用自动续期）
morning-cal auth token "<YOUR_ID_TOKEN>"
morning-cal auth token "<ID_TOKEN>" --refresh "<REFRESH_TOKEN>"

# 确认登录状态
morning-cal auth status

# 清除本地令牌（切换回本地存储）
morning-cal auth logout
```

## 常用命令

```bash
# 查看今日日程
morning-cal today

# 查询日程列表
morning-cal event list --start 2026-12-01 --end 2026-12-31 --category meeting

# 创建日程
morning-cal event create "团队周会" --date 2026-12-29 --start 10:00 --end 11:00 --category meeting --location "会议室A"

# 更新 / 完成 / 删除日程
morning-cal event update <id> --start 14:00 --end 15:00
morning-cal event complete <id>
morning-cal event delete <id>
```

所有命令都支持 `--json` 输出，方便脚本或 AI Agent 调用。

## MCP 服务配置

在 Claude Desktop / Cursor / Antigravity 等客户端中添加：

```json
{
  "mcpServers": {
    "morning-calendar": {
      "command": "morning-cal",
      "args": ["mcp"]
    }
  }
}
```
