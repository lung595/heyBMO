// bmo-pc: the MCP server that lets an AI control this PC, its tools grouped by what they touch.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerApps } from './tools/apps.ts';
import { registerBmo } from './tools/bmo.ts';
import { registerClipboard } from './tools/clipboard.ts';
import { registerDms } from './tools/dms.ts';
import { registerDmsData } from './tools/dms-data.ts';
import { registerMedia } from './tools/media.ts';
import { registerMemory } from './tools/memory.ts';
import { registerNetwork } from './tools/network.ts';
import { registerNotes } from './tools/notes.ts';
import { registerNotifications } from './tools/notifications.ts';
import { registerScreen } from './tools/screen.ts';
import { registerSettings } from './tools/settings.ts';
import { registerShell } from './tools/shell.ts';
import { registerSkills } from './tools/skills.ts';
import { registerSystem } from './tools/system.ts';
import { registerWeb } from './tools/web.ts';
import { registerWindows } from './tools/windows.ts';

export function buildServer(): McpServer {
  const s = new McpServer({ name: 'bmo-pc', version: '0.1.0' });
  registerMedia(s);
  registerApps(s);
  registerBmo(s);
  registerSettings(s);
  registerShell(s);
  registerDms(s);
  registerNetwork(s);
  registerScreen(s);
  registerSkills(s);
  registerMemory(s);
  registerSystem(s);
  registerClipboard(s);
  registerNotifications(s);
  registerWindows(s);
  registerNotes(s);
  registerWeb(s);
  registerDmsData(s);
  return s;
}
