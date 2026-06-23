const { 
    makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason 
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const express = require('express');
const readline = require('readline');

const app = express();
const PORT = process.env.PORT || 5000;

// Cloud Server Keep-Alive Ping
app.get('/', (req, res) => {
    res.send('⚡ Bot Server is Running Successfully!');
});
app.listen(PORT, () => {
    console.log(`🌐 Web Server active on port ${PORT}`);
});

let isBotActive = true;

async function startBot(configNumber) {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

    const sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }),
        browser: ["Ubuntu", "Chrome", "20.0.04"]
    });

    sock.ev.on('creds.update', saveCreds);

    // Connection Handling
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect.error?.output?.statusCode) !== DisconnectReason.loggedOut;
            console.log('🔌 Connection closed, reconnecting...');
            if (shouldReconnect) startBot(configNumber);
        } else if (connection === 'open') {
            console.log('✅ Connected successfully! Bot is fully operational.');
        }
    });

    // Automatic Pairing Code Generator
    if (!sock.authState.creds.registered) {
        console.log(`\n📡 Waiting for WhatsApp servers to sync for number: ${configNumber}...`);
        setTimeout(async () => {
            try {
                console.log("🚀 Requesting pairing code safely...");
                let code = await sock.requestPairingCode(configNumber);
                code = code?.match(/.{1,4}/g)?.join('-') || code;
                console.log("\n=============================================");
                console.log(`🔑 YOUR WHATSAPP PAIRING CODE: ${code}`);
                console.log("=============================================\n");
            } catch (err) {
                console.log("❌ Connection busy, retrying in 5 seconds...");
                setTimeout(async () => {
                    try {
                        let code = await sock.requestPairingCode(configNumber);
                        code = code?.match(/.{1,4}/g)?.join('-') || code;
                        console.log(`🔑 RETRY PAIRING CODE: ${code}`);
                    } catch (e) { console.log("❌ Error. Please check configuration."); }
                }, 5000);
            }
        }, 7000);
    }

    // Messages Listener (All Commands)
    sock.ev.on('messages.upsert', async (m) => {
        const msg = m.messages[0];
        if (!msg || !msg.message) return;

        const chat = msg.key.remoteJid;
        const sender = msg.key.participant || msg.key.remoteJid;
        const isGroup = chat.endsWith('@g.us');
        
        let body = msg.message.conversation || 
                   msg.message.extendedTextMessage?.text || 
                   msg.message.imageMessage?.caption || 
                   msg.message.videoMessage?.caption || '';

        body = body.trim().toLowerCase();

        if (body) console.log(`📩 [LOG] Message in ${chat}: "${body}"`);

        // 1. ✨ AUTO REACTION FEATURE (Har naye message par ❤️)
        if (!msg.key.fromMe) {
            try {
                await sock.sendMessage(chat, {
                    react: { text: '❤️', key: msg.key }
                });
            } catch (err) { console.log("Reaction Error:", err); }
        }

        if (body === 'active') {
            isBotActive = true;
            await sock.sendMessage(chat, { text: "✅ Bot successfully activated for management." });
            return;
        }
        if (body === 'stop bot') {
            isBotActive = false;
            await sock.sendMessage(chat, { text: "🛑 Bot has been paused." });
            return;
        }

        if (!isBotActive) return;

        // .tagall Command
        if (isGroup && body === '.tagall') {
            try {
                const groupMetadata = await sock.groupMetadata(chat);
                const participants = groupMetadata.participants;
                let mentionText = "📢 *Attention Everyone!* 📢\n\n";
                let mentions = [];

                for (let mem of participants) {
                    mentionText += `@${mem.id.split('@')[0]} `;
                    mentions.push(mem.id);
                }
                await sock.sendMessage(chat, { text: mentionText, mentions: mentions });
            } catch (err) { console.log(err); }
            return;
        }

        // 2. 🥾 .kick COMMAND (REPLY TO TARGET MESSAGE)
        if (isGroup && body === '.kick') {
            try {
                const quotedMessage = msg.message.extendedTextMessage?.contextInfo;
                const targetUser = quotedMessage?.participant;

                if (!targetUser) {
                    await sock.sendMessage(chat, { text: "❌ Kisi ke message ko reply (mention) kar ke *.kick* likhein!" });
                    return;
                }

                const groupMetadata = await sock.groupMetadata(chat);
                const groupAdmins = groupMetadata.participants.filter(p => p.admin !== null).map(p => p.id);
                const isSenderAdmin = groupAdmins.includes(sender);
                const isBotAdmin = groupAdmins.includes(sock.user.id.split(':')[0] + '@s.whatsapp.net');

                if (!isSenderAdmin) {
                    await sock.sendMessage(chat, { text: "❌ Yeh command sirf Group Admins istemal kar sakte hain." });
                    return;
                }

                if (!isBotAdmin) {
                    await sock.sendMessage(chat, { text: "❌ Mujhe pehle Group Admin banayein taake main kisi ko remove kar sakoon." });
                    return;
                }

                await sock.groupParticipantsUpdate(chat, [targetUser], "remove");
                await sock.sendMessage(chat, { text: `🥾 @${targetUser.split('@')[0]} ko group se remove kar diya gaya hai.`, mentions: [targetUser] });

            } catch (err) { 
                console.log("Kick Error:", err); 
            }
            return;
        }

        // Anti-Link Protection
        if (isGroup && (body.includes('http://') || body.includes('https://') || body.includes('www.'))) {
            try {
                const groupMetadata = await sock.groupMetadata(chat);
                const groupAdmins = groupMetadata.participants.filter(p => p.admin !== null).map(p => p.id);
                const isSenderAdmin = groupAdmins.includes(sender);

                if (!isSenderAdmin) {
                    await sock.sendMessage(chat, { delete: msg.key });
                    await sock.groupParticipantsUpdate(chat, [sender], "remove");
                }
            } catch (err) { console.log(err); }
        }
    });

    // Fire Reaction Monitor
    sock.ev.on('messages.reaction', async (reactions) => {
        if (!isBotActive) return;
        for (const reaction of reactions) {
            if (reaction.reaction?.text === '🔥') {
                try {
                    await sock.sendMessage(reaction.key.remoteJid, { delete: reaction.key });
                } catch (err) { console.log(err); }
            }
        }
    });
}

// =========================================================
// ⚙️ INTERACTIVE TERMINAL INPUT
// =========================================================
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

console.log("\n[ SYSTEM INITIALIZED ]\n");
rl.question('📱 Please enter your WhatsApp number (e.g., 923XXXXXXXXX): ', (number) => {
    const cleanedNumber = number.replace(/[^0-9]/g, '');
    if (cleanedNumber.length < 10) {
        console.log("❌ Invalid number. Please restart and try again.");
        rl.close();
    } else {
        startBot(cleanedNumber);
        rl.close();
    }
});
