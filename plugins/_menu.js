const { Sparky, commands, isPublic } = require("../lib");
const config = require("../config.js");
const { detectPlatform } = require("./pluginsCore/utils");

function getCommandName(command) {
  if (command.cmdName) return command.cmdName.trim();
  if (typeof command.name === "string") return command.name.split(/[\s(?,:/]/)[0].trim();
  if (typeof command.pattern === "string") return command.pattern.split(/[\s(?,:/]/)[0].trim();
  if (command.name instanceof RegExp) {
    const match = command.name.source.replace(/^\^/, "").match(/[a-zA-Z0-9_\u00A0-\uFFFF-]+/);
    return match ? match[0].trim() : "";
  }
  return "";
}

const CATEGORY_LABELS = {
  app: "SYSTEM & APP",
  downloader: "DOWNLOADERS",
  youtube: "YOUTUBE",
  converters: "CONVERTERS & MEDIA",
  group: "GROUP TOOLS",
  group_automation: "GROUP AUTOMATION",
  owner: "OWNER TOOLS",
  misc: "GENERAL",
};

Sparky({
  name: "menu",
  category: "misc",
  fromMe: isPublic,
  desc: "Show available commands",
}, async ({ client, m, args }) => {
  try {
    const botParts = String(config.BOT_INFO || "VFX BOT;SOURAJITVFX").split(";");
    const botName = (botParts[0] || "VFX BOT").trim();
    const botOwner = (botParts[1] || "SOURAJITVFX").trim();
    const prefix = m.prefix || (config.HANDLERS === "false" ? "" : config.HANDLERS || ".");
    const prefixLabel = prefix || "(none)";

    if (args) {
      const query = args.trim().toLowerCase().replace(/^[^\w]+/, "");
      const command = commands.find((item) => {
        const name = getCommandName(item).toLowerCase();
        return name === query || (item.name instanceof RegExp && item.name.test(args));
      });
      if (!command) return m.reply("Command not found. Type *menu* to browse available commands.");
      return m.reply(`╭─〔 *${getCommandName(command)}* 〕\n│ ${command.desc || "No description available."}\n╰────────────`);
    }

    const grouped = new Map();
    const seen = new Set();
    for (const command of commands) {
      if (command.dontAddCommandList) continue;
      const name = getCommandName(command);
      if (!name) continue;
      const category = String(command.category || command.type || "misc").toLowerCase();
      const key = `${category}:${name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!grouped.has(category)) grouped.set(category, []);
      grouped.get(category).push(name);
    }

    const now = new Date().toLocaleString("en-IN", {
      timeZone: config.TIMEZONE || "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    });
    const uptime = typeof m.uptime === "function" ? await m.uptime() : "Online";
    const lines = [
      `╭━━━〔 *${botName.toUpperCase()}* 〕━━━╮`,
      `│  *OWNER*  ${botOwner}`,
      `│  *MODE*   ${(config.WORK_TYPE || "public").toUpperCase()}`,
      `│  *PREFIX* ${prefixLabel}`,
      `│  *HOST*   ${detectPlatform()}`,
      `│  *UPTIME* ${uptime}`,
      `│  *TIME*   ${now}`,
      `│  *CMDS*   ${seen.size}`,
      `╰━━━━━━━━━━━━━━━━━━━━╯`,
      "",
      "╭─〔 *QUICK START* 〕",
      `│ ${prefix}play <song name> — YouTube audio`,
      `│ ${prefix}song <song name> — Search songs`,
      `│ ${prefix}ytmp4 <YouTube URL> — Video qualities`,
      `│ ${prefix}menu <command> — Command details`,
      "╰──────────────",
      "",
    ];

    [...grouped.keys()].sort().forEach((category) => {
      const names = grouped.get(category).sort((a, b) => a.localeCompare(b));
      lines.push(`╭─〔 *${CATEGORY_LABELS[category] || category.replace(/_/g, " ").toUpperCase()}* · ${names.length} 〕`);
      for (let i = 0; i < names.length; i += 4) {
        lines.push(`│  ${names.slice(i, i + 4).map((name) => `${prefix}${name}`).join("  ·  ")}`);
      }
      lines.push("╰────────────────────", "");
    });
    lines.push("*VFX BOT* · WhatsApp assistant");
    const text = lines.join("\n");
    const mediaUrl = (botParts[2] || "").trim();
    const menuType = String(config.MENU_TYPE || "text").toLowerCase();

    if (mediaUrl && /^https?:\/\//i.test(mediaUrl) && menuType === "image") {
      try {
        return await client.sendMessage(m.jid, { image: { url: mediaUrl }, caption: text }, { quoted: m });
      } catch (error) {
        console.warn("Menu image unavailable; sending text menu:", error.message);
      }
    }
    return await client.sendMessage(m.jid, { text }, { quoted: m });
  } catch (error) {
    console.error("Error in menu command:", error);
    return m.reply("Could not build the menu right now. Please try again.");
  }
});
