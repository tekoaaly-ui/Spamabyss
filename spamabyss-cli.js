#!/usr/bin/env node
import { input, password, confirm, select } from '@inquirer/prompts';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

console.log('\n=============================================');
console.log('🛡️  Iron Tarpit Graphical CLI Installer 🛡️');
console.log('=============================================\n');

async function main() {
  const isWindows = process.platform === 'win32';
  const isWsl = !isWindows && fs.existsSync('/proc/version') && fs.readFileSync('/proc/version', 'utf8').toLowerCase().includes('microsoft');

  console.log(`Detected Platform: ${isWindows ? 'Windows' : isWsl ? 'WSL (Windows Subsystem for Linux)' : 'Linux'}\n`);

  const action = await select({
    message: 'What would you like to do?',
    choices: [
      { name: 'Install / Configure Iron Tarpit', value: 'install' },
      { name: 'Start Iron Tarpit (Docker)', value: 'start' },
      { name: 'Stop Iron Tarpit (Docker)', value: 'stop' },
      { name: 'Exit', value: 'exit' },
    ],
  });

  if (action === 'exit') {
    console.log('Goodbye!');
    process.exit(0);
  }

  if (action === 'start') {
    console.log('Starting Docker containers...');
    try {
      execSync('docker compose up -d', { stdio: 'inherit' });
      console.log('✅ Iron Tarpit started successfully!');
    } catch (e) {
      console.error('❌ Failed to start Docker containers. Make sure Docker is running.');
    }
    return;
  }

  if (action === 'stop') {
    console.log('Stopping Docker containers...');
    try {
      execSync('docker compose down', { stdio: 'inherit' });
      console.log('✅ Iron Tarpit stopped successfully!');
    } catch (e) {
      console.error('❌ Failed to stop Docker containers.');
    }
    return;
  }

  // Installation Flow
  console.log('\n--- Configuration Wizard ---\n');

  let existingEnv = {};
  if (fs.existsSync('.env')) {
    const envFile = fs.readFileSync('.env', 'utf8');
    envFile.split('\n').forEach(line => {
      const match = line.match(/^([^=]+)=(.*)$/);
      if (match) existingEnv[match[1]] = match[2];
    });
    console.log('Found existing .env file. Defaults will be based on current config.\n');
  }

  const openRouterKey = await password({
    message: 'Enter OpenRouter API Key (required for LLM AI):',
    default: existingEnv.OPENROUTER_API_KEY || ''
  });

  const openRouterModel = await input({
    message: 'Enter OpenRouter Model:',
    default: existingEnv.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free'
  });

  const groqKey = await password({
    message: 'Enter Groq API Key (required for fast Whisper transcription):',
    default: existingEnv.GROQ_API_KEY || ''
  });

  const ttsVoice = await select({
    message: 'Select Default TTS Voice:',
    choices: [
      { name: 'es-MX-JorgeNeural (Spanish Mexico Male)', value: 'es-MX-JorgeNeural' },
      { name: 'es-ES-AlvaroNeural (Spanish Spain Male)', value: 'es-ES-AlvaroNeural' },
      { name: 'es-ES-ElviraNeural (Spanish Spain Female)', value: 'es-ES-ElviraNeural' },
      { name: 'en-US-ChristopherNeural (English US Male)', value: 'en-US-ChristopherNeural' }
    ],
    default: existingEnv.TTS_VOICE || 'es-MX-JorgeNeural'
  });

  const adminUser = await input({
    message: 'Dashboard Admin Username:',
    default: existingEnv.DASHBOARD_USER || 'admin'
  });

  const adminPass = await password({
    message: 'Dashboard Admin Password (will be hashed securely):',
    default: 'cojonera-spammers'
  });

  const useTelegram = await confirm({
    message: 'Configure Telegram notifications?',
    default: !!existingEnv.TELEGRAM_BOT_TOKEN
  });

  let telegramToken = existingEnv.TELEGRAM_BOT_TOKEN || '';
  let telegramChatId = existingEnv.TELEGRAM_CHAT_ID || '';
  if (useTelegram) {
    telegramToken = await input({ message: 'Telegram Bot Token:', default: telegramToken });
    telegramChatId = await input({ message: 'Telegram Chat ID:', default: telegramChatId });
  }

  const asteriskHost = await input({
    message: 'Asterisk SIP URI for Honeypot (Press Enter to use default internal Docker URI):',
    default: existingEnv.ASTERISK_SIP_URI || 'sip:honeypot@asterisk:5060'
  });

  // Hash password using bcrypt or fallback
  console.log('\nHashing dashboard password...');
  let passHash = '';
  try {
    const bcrypt = await import('bcryptjs');
    passHash = bcrypt.default.hashSync(adminPass, 10);
  } catch (e) {
    console.log('bcryptjs not found in current context, using basic fallback (or install bcryptjs in root).');
    // Basic fallback or just save plain if bcrypt is unavailable in script context
    // In our project detector has bcryptjs. We can spawn node to do it.
    try {
      passHash = execSync(`node -e "console.log(require('./detector/node_modules/bcryptjs').hashSync('${adminPass}', 10))"`).toString().trim();
    } catch(err) {
      console.error("Could not hash password securely during CLI step. Will save as plain DASHBOARD_PASSWORD (not recommended for prod).");
    }
  }

  const envContent = `
# Iron Tarpit Environment Configuration
# Generated by CLI Installer

# Orchestrator (AI & Audio)
OPENROUTER_API_KEY=${openRouterKey}
OPENROUTER_MODEL=${openRouterModel}
GROQ_API_KEY=${groqKey}
TTS_VOICE=${ttsVoice}

# Dashboard Security
DASHBOARD_USER=${adminUser}
${passHash ? \`DASHBOARD_PASSWORD_HASH=\${passHash.replace(/\\$/g, '$$$$')}\` : \`DASHBOARD_PASSWORD=\${adminPass}\`}
DASHBOARD_SECRET=${crypto.randomBytes(32).toString('hex')}

# Notifications
TELEGRAM_BOT_TOKEN=${telegramToken}
TELEGRAM_CHAT_ID=${telegramChatId}

# Asterisk
ASTERISK_SIP_URI=${asteriskHost}
SCAM_CONFIDENCE_THRESHOLD=0.70
AUDIOSOCKET_PORT=9000
`.trim() + '\n';

  fs.writeFileSync('.env', envContent);
  console.log('✅ Saved configuration to .env');

  // Ensure config directory exists
  if (!fs.existsSync('./config')) {
    fs.mkdirSync('./config');
    console.log('✅ Created ./config directory for local persistence');
  }

  if (!fs.existsSync('./config/personas.json')) {
    fs.writeFileSync('./config/personas.json', JSON.stringify([], null, 2));
    console.log('✅ Initialized empty personas.json');
  }

  if (!fs.existsSync('./config/settings.json')) {
    fs.writeFileSync('./config/settings.json', JSON.stringify({}, null, 2));
    console.log('✅ Initialized empty settings.json');
  }

  const startNow = await confirm({
    message: 'Do you want to build and start Iron Tarpit now?',
    default: true
  });

  if (startNow) {
    console.log('\nBuilding and starting Docker containers (this may take a minute)...\n');
    try {
      execSync('docker compose up -d --build', { stdio: 'inherit' });
      console.log('\n🎉 Iron Tarpit is now running!');
      console.log('👉 Access the Dashboard at: http://127.0.0.1:3000');
    } catch (e) {
      console.error('\n❌ Failed to start Docker containers. Check errors above.');
    }
  } else {
    console.log('\n✅ Setup complete! You can start the system later with: node spamabyss-cli.js');
  }
}

main().catch(console.error);
