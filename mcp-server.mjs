#!/usr/bin/env node
import readline from "node:readline";
import {
  getConfig,
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  completeEvent,
  deleteEvent,
} from "./lib/calendar-store.mjs";

const PROTOCOL_VERSION = "2024-11-05";

const TOOLS = [
  {
    name: "list_events",
    description: "查询晨光日程列表，支持按日期范围、分类、关键词和完成状态筛选。",
    inputSchema: {
      type: "object",
      properties: {
        startDate: { type: "string", description: "起始日期 YYYY-MM-DD（含）" },
        endDate: { type: "string", description: "结束日期 YYYY-MM-DD（含）" },
        category: {
          type: "string",
          enum: ["work", "personal", "meeting", "important"],
          description: "日程分类",
        },
        search: { type: "string", description: "关键词搜索（匹配标题、地点、备注）" },
        includeCompleted: { type: "boolean", description: "是否包含已完成日程，默认 true" },
      },
    },
  },
  {
    name: "get_event",
    description: "按 ID 获取单条日程详情。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "日程 ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "create_event",
    description: "创建一条新日程。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "日程标题（1-80 字符）" },
        startDate: { type: "string", description: "开始日期 YYYY-MM-DD，默认今天" },
        endDate: { type: "string", description: "结束日期 YYYY-MM-DD，默认同开始日期" },
        startTime: { type: "string", description: "开始时间 HH:MM，默认 09:00" },
        endTime: { type: "string", description: "结束时间 HH:MM，默认 10:00" },
        allDay: { type: "boolean", description: "是否全天日程" },
        category: {
          type: "string",
          enum: ["work", "personal", "meeting", "important"],
          description: "分类，默认 work",
        },
        repeat: {
          type: "string",
          enum: ["none", "daily", "weekly", "weekdays", "monthly"],
          description: "重复规则，默认 none",
        },
        reminder: { type: "number", description: "提前提醒分钟数（-1 表示不提醒），默认 15" },
        location: { type: "string", description: "地点或会议链接" },
        notes: { type: "string", description: "备注" },
      },
      required: ["title"],
    },
  },
  {
    name: "update_event",
    description: "更新已有日程的字段。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "日程 ID" },
        title: { type: "string" },
        startDate: { type: "string" },
        endDate: { type: "string" },
        startTime: { type: "string" },
        endTime: { type: "string" },
        allDay: { type: "boolean" },
        category: { type: "string", enum: ["work", "personal", "meeting", "important"] },
        repeat: { type: "string", enum: ["none", "daily", "weekly", "weekdays", "monthly"] },
        reminder: { type: "number" },
        location: { type: "string" },
        notes: { type: "string" },
        completed: { type: "boolean" },
      },
      required: ["id"],
    },
  },
  {
    name: "complete_event",
    description: "标记日程为已完成或未完成。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "日程 ID" },
        completed: { type: "boolean", description: "true 为完成，false 为未完成，默认 true" },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_event",
    description: "按 ID 删除一条日程。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "日程 ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "get_status",
    description: "查看当前 MCP 服务的数据存储模式（云端或本地）与配置信息。",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "list_events":
      return listEvents(args);
    case "get_event":
      return getEvent(args.id);
    case "create_event":
      return createEvent(args);
    case "update_event": {
      const { id, ...patch } = args;
      return updateEvent(id, patch);
    }
    case "complete_event":
      return completeEvent(args.id, args.completed ?? true);
    case "delete_event":
      return deleteEvent(args.id);
    case "get_status": {
      const cfg = getConfig();
      return {
        mode: cfg.mode,
        projectId: cfg.projectId,
        databaseId: cfg.databaseId,
        email: cfg.email || null,
        ownerId: cfg.ownerId,
        storePath: cfg.storePath,
        hasToken: Boolean(cfg.idToken),
        hasRefreshToken: Boolean(cfg.refreshToken),
      };
    }
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== "2.0") return;
  const { id, method, params } = msg;

  if (id === undefined || id === null) return;

  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: {
            name: "morning-calendar-mcp",
            version: "1.0.0",
          },
        },
      });
      return;
    }

    if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      send({
        jsonrpc: "2.0",
        id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (method === "tools/call") {
      const { name, arguments: toolArgs } = params || {};
      const data = await handleToolCall(name, toolArgs);
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      });
      return;
    }

    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    if (method === "tools/call") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `错误: ${err.message}` }],
          isError: true,
        },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err.message },
      });
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    void handleMessage(parsed);
  } catch {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }
});
