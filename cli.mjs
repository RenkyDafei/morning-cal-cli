#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  getConfig,
  saveUserConfig,
  clearAuthConfig,
  todayLocalDate,
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  completeEvent,
  deleteEvent,
} from "./lib/calendar-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i++;
        }
      }
    } else if (token === "-v") {
      flags.version = true;
    } else if (token === "-h") {
      flags.help = true;
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0] || "help", args: positionals.slice(1), flags };
}

const CATEGORY_LABELS = {
  work: "工作",
  personal: "个人",
  meeting: "会议",
  important: "重要",
};

function printEvent(ev) {
  const status = ev.completed ? "[x]" : "[ ]";
  const time = ev.allDay ? "全天" : `${ev.startTime}-${ev.endTime}`;
  const cat = CATEGORY_LABELS[ev.category] || ev.category;
  const dateRange =
    ev.endDate && ev.endDate !== ev.startDate
      ? `${ev.startDate} ~ ${ev.endDate}`
      : ev.startDate;
  console.log(`${status} ${ev.id} | ${dateRange} ${time} | [${cat}] ${ev.title}`);
  if (ev.location) console.log(`    地点: ${ev.location}`);
  if (ev.notes) console.log(`    备注: ${ev.notes}`);
}

function printHelp() {
  console.log(`晨光日程 CLI (morning-cal) v${pkg.version}

安装:
  npm install -g github:RenkyDafei/morning-cal-cli

登录认证:
  morning-cal auth login                        打开网页版登录并引导配置令牌
  morning-cal auth token <ID_TOKEN> [--refresh <REFRESH_TOKEN>]
                                                手动写入云端令牌（支持自动续期）
  morning-cal auth status [--json]              查看当前登录状态与存储模式
  morning-cal auth logout                       清除本地登录凭证

日程管理:
  morning-cal today [--json]                    查看今日日程
  morning-cal event list [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--category work|personal|meeting|important] [--search 关键词] [--incomplete] [--json]
  morning-cal event get <id> [--json]
  morning-cal event create <标题> [--date YYYY-MM-DD] [--end-date YYYY-MM-DD] [--start HH:MM] [--end HH:MM] [--all-day] [--category work] [--repeat none] [--reminder 15] [--location 地点] [--notes 备注] [--json]
  morning-cal event update <id> [--title 标题] [--date YYYY-MM-DD] [--end-date YYYY-MM-DD] [--start HH:MM] [--end HH:MM] [--all-day true|false] [--category ...] [--repeat ...] [--reminder ...] [--location ...] [--notes ...] [--json]
  morning-cal event complete <id> [--undo] [--json]
  morning-cal event delete <id> [--json]

快捷别名:
  morning-cal list / add / update / done / delete

MCP 服务:
  morning-cal mcp                               以 stdio 模式启动 MCP 服务

选项:
  --version, -v                                 显示版本号
  --help, -h                                    显示帮助信息
  --json                                        以 JSON 格式输出（方便 AI Agent 调用）
`);
}

function output(data, asJson, formatter) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    formatter(data);
  }
}

function openBrowser(url) {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "start"
        : "xdg-open";
  try {
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true });
    child.unref();
  } catch {
    // Ignore if browser cannot be launched automatically
  }
}

async function handleAuth(sub, args, flags, asJson) {
  switch (sub) {
    case "login": {
      const loginUrl = "https://morning-calendar.cloud.run";
      console.log(`正在为你打开晨光日程网页版: ${loginUrl}`);
      console.log("请在完成 Google 登录后，按 F12 打开 Console（控制台）获取令牌，然后执行：");
      console.log('  morning-cal auth token "<YOUR_ID_TOKEN>"');
      console.log("如需长期免重新登录（自动续期），可同时传入 refreshToken：");
      console.log('  morning-cal auth token "<ID_TOKEN>" --refresh "<REFRESH_TOKEN>"');
      openBrowser(loginUrl);
      break;
    }

    case "token": {
      const token = args[0] || flags.token;
      if (!token) {
        throw new Error("请提供令牌: morning-cal auth token <YOUR_ID_TOKEN>");
      }
      const patch = { idToken: String(token) };
      if (flags.refresh) patch.refreshToken = String(flags.refresh);
      const savedPath = saveUserConfig(patch);
      const cfg = getConfig();
      output(
        { ok: true, mode: cfg.mode, email: cfg.email, ownerId: cfg.ownerId, configPath: savedPath, hasRefreshToken: Boolean(cfg.refreshToken) },
        asJson,
        (res) => {
          console.log("已保存登录令牌，当前模式：云端同步");
          if (res.email) console.log(`账号: ${res.email}`);
          console.log(`自动续期: ${res.hasRefreshToken ? "已启用" : "未配置（可加 --refresh 启用）"}`);
          console.log(`配置文件: ${res.configPath}`);
        }
      );
      break;
    }

    case "status": {
      const cfg = getConfig();
      const safe = {
        mode: cfg.mode,
        projectId: cfg.projectId,
        databaseId: cfg.databaseId,
        email: cfg.email || null,
        ownerId: cfg.ownerId,
        hasToken: Boolean(cfg.idToken),
        hasRefreshToken: Boolean(cfg.refreshToken),
        storePath: cfg.storePath,
        userConfigPath: cfg.userConfigPath,
      };
      output(safe, asJson, (s) => {
        console.log(`模式: ${s.mode === "firestore" ? "云端同步" : "本地存储"}`);
        if (s.email) console.log(`账号: ${s.email}`);
        console.log(`项目: ${s.projectId} / 数据库: ${s.databaseId}`);
        console.log(`用户 ID: ${s.ownerId}`);
        console.log(`令牌: ${s.hasToken ? "已配置" : "未配置"} / 自动续期: ${s.hasRefreshToken ? "已启用" : "未启用"}`);
        console.log(`本地数据文件: ${s.storePath}`);
        console.log(`配置文件: ${s.userConfigPath}`);
      });
      break;
    }

    case "logout": {
      const savedPath = clearAuthConfig();
      output({ ok: true, mode: "local", configPath: savedPath }, asJson, () => {
        console.log("已清除本地登录令牌，已切换回本地存储模式。");
      });
      break;
    }

    default:
      throw new Error(`未知 auth 子命令: ${sub || "(空)"}。可用: login / token / status / logout`);
  }
}

async function handleEvent(sub, args, flags, asJson) {
  switch (sub) {
    case "list": {
      const events = await listEvents({
        startDate: flags.start,
        endDate: flags.end,
        category: flags.category,
        search: flags.search,
        includeCompleted: !flags.incomplete,
      });
      output(events, asJson, (rows) => {
        if (!rows.length) {
          console.log("暂无符合条件的日程。");
          return;
        }
        rows.forEach(printEvent);
      });
      break;
    }

    case "get": {
      const ev = await getEvent(args[0]);
      output(ev, asJson, printEvent);
      break;
    }

    case "create":
    case "add": {
      const title = args.join(" ") || flags.title;
      const ev = await createEvent({
        title,
        startDate: flags.date || flags["start-date"],
        endDate: flags["end-date"],
        startTime: flags.start,
        endTime: flags.end,
        allDay: Boolean(flags["all-day"]),
        category: flags.category,
        repeat: flags.repeat,
        reminder: flags.reminder !== undefined ? Number(flags.reminder) : undefined,
        location: flags.location,
        notes: flags.notes,
      });
      output(ev, asJson, (row) => {
        console.log("已创建日程：");
        printEvent(row);
      });
      break;
    }

    case "update": {
      const id = args[0];
      const patch = {};
      if (flags.title !== undefined) patch.title = flags.title;
      if (flags.date !== undefined || flags["start-date"] !== undefined) {
        patch.startDate = flags.date ?? flags["start-date"];
      }
      if (flags["end-date"] !== undefined) patch.endDate = flags["end-date"];
      if (flags.start !== undefined) patch.startTime = flags.start;
      if (flags.end !== undefined) patch.endTime = flags.end;
      if (flags["all-day"] !== undefined) {
        patch.allDay = flags["all-day"] === true || flags["all-day"] === "true";
      }
      if (flags.category !== undefined) patch.category = flags.category;
      if (flags.repeat !== undefined) patch.repeat = flags.repeat;
      if (flags.reminder !== undefined) patch.reminder = Number(flags.reminder);
      if (flags.location !== undefined) patch.location = flags.location;
      if (flags.notes !== undefined) patch.notes = flags.notes;
      const ev = await updateEvent(id, patch);
      output(ev, asJson, (row) => {
        console.log("已更新日程：");
        printEvent(row);
      });
      break;
    }

    case "complete":
    case "done": {
      const completed = !flags.undo;
      const ev = await completeEvent(args[0], completed);
      output(ev, asJson, (row) => {
        console.log(completed ? "已标记完成：" : "已取消完成：");
        printEvent(row);
      });
      break;
    }

    case "delete":
    case "rm": {
      const res = await deleteEvent(args[0]);
      output(res, asJson, () => {
        console.log(`已删除日程: ${res.id}`);
      });
      break;
    }

    default:
      throw new Error(`未知 event 子命令: ${sub || "(空)"}。可用: list / get / create / update / complete / delete`);
  }
}

async function main() {
  const { command, args, flags } = parseArgs(process.argv.slice(2));
  const asJson = Boolean(flags.json);

  if (flags.version || command === "--version" || command === "version") {
    console.log(pkg.version);
    return;
  }

  if (flags.help || command === "help" || command === "--help") {
    printHelp();
    return;
  }

  switch (command) {
    case "auth":
      await handleAuth(args[0], args.slice(1), flags, asJson);
      break;

    case "event":
      await handleEvent(args[0], args.slice(1), flags, asJson);
      break;

    case "today": {
      const d = todayLocalDate();
      const events = await listEvents({ startDate: d, endDate: d });
      output(events, asJson, (rows) => {
        console.log(`今日日程 (${d})：`);
        if (!rows.length) {
          console.log("  今天没有安排日程。");
          return;
        }
        rows.forEach(printEvent);
      });
      break;
    }

    case "list":
    case "get":
    case "add":
    case "create":
    case "update":
    case "done":
    case "complete":
    case "delete":
    case "rm":
      await handleEvent(command, args, flags, asJson);
      break;

    case "mcp":
      await import("./mcp-server.mjs");
      break;

    default:
      console.error(`未知命令: ${command}`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`错误: ${err.message}`);
  process.exit(1);
});
