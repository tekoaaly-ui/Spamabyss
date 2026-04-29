const axios = require('axios');

function escapeMarkdown(value = '') {
  return String(value).replace(/([_*[\]()~`>#+\-=|{}.!])/g, '\\$1');
}

function buildMessage(type, data = {}) {
  if (type === 'call_started') {
    return [
      '*Call started*',
      `Caller: \`${escapeMarkdown(data.caller || 'unknown')}\``,
      `Type: \`${escapeMarkdown(data.scamType || 'unknown')}\``,
      `Call ID: \`${escapeMarkdown(data.callId || 'unknown')}\``
    ].join('\n');
  }

  if (type === 'call_ended') {
    return [
      '*Call ended*',
      `Call ID: \`${escapeMarkdown(data.callId || 'unknown')}\``,
      `Duration: \`${escapeMarkdown(data.duration || 0)}s\``,
      `Turns: \`${escapeMarkdown(data.turns || 0)}\``
    ].join('\n');
  }

  if (type === 'intel_found') {
    return [
      '*Intel found*',
      `Call ID: \`${escapeMarkdown(data.callId || 'unknown')}\``,
      `Kind: \`${escapeMarkdown(data.kind || 'unknown')}\``,
      `Value: \`${escapeMarkdown(data.value || '')}\``
    ].join('\n');
  }

  return `*SpamAbyss Iron Tarpit event*\n\`${escapeMarkdown(JSON.stringify(data))}\``;
}

async function notifyTelegram(type, data = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.log('Telegram disabled:', type, data);
    return false;
  }

  await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
    chat_id: chatId,
    text: buildMessage(type, data),
    parse_mode: 'MarkdownV2'
  }, { timeout: 10000 });

  return true;
}

module.exports = { notifyTelegram, buildMessage };
