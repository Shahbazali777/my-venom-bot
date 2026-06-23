const { 
    makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    downloadMediaMessage
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const express = require('express');
const readline = require('readline');

const app = express();
const PORT = process.env.PORT || 5000;

app.get('/', (req, res) => { res.send('⚡ Ultimate Bot Server Running!'); });
app.listen(PORT, () => { console.log(`🌐 Active on port ${PORT}`); });

let isBotActive = true;

// Bad words array for content filtering
const badWords = ['badvideo', 'porn', 'xxx', 'fuch', 'abuse']; 

async function startBot(configNumber) {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

    const sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }),
        browser: ["Ubuntu", "Chrome", "20.0.04"]
    });

    sock.ev.on('creds.update', saveCreds);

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

    // 1. 👋 AUTO WELCOME NEW MEMBERS
    sock.ev.on('group-participants.update', async (anu) => {
        if (!isBotActive) return;
        try {
            if (anu.action === 'add') {
                const chat = anu.id;
                for (let num of anu.participants) {
                    await sock.sendMessage(chat, { 
                        text: `✨ *Welcome to the group!* @${num.split('@')[0]} \nEnjoy your stay here!`, 
                        mentions: [num] 
                    });
                }
            }
        } catch (err) { console.log("Welcome Error:", err); }
    });

    // Messages Listener
    sock.ev.on('messages.upsert', async (m) => {
        const msg = m.messages[0];
        if (!msg || !msg.message) return;

        const chat = msg.key.remoteJid;
        const sender = msg.key.participant || msg.key.remoteJid;
        const isGroup = chat.endsWith('@g.us');
        
        // 2. 👁️ ANTI-VIEW ONCE AUTOMATIC REVERT
        const isViewOnce = msg.message.viewOnceMessageV2 || msg.message.viewOnceMessage;
        if (isViewOnce && isBotActive) {
            try {
                console.log("📸 View Once Media Detected!");
                const viewOnceContent = msg.message.viewOnceMessageV2?.message || msg.message.viewOnceMessage?.message;
                const mediaType = viewOnceContent.imageMessage ? 'image' : 'video';
                const mediaMessage = viewOnceContent.imageMessage || viewOnceContent.videoMessage;

                const buffer = await downloadMediaMessage({ message: viewOnceContent }, 'buffer', {}, { logger: pino({ level: 'silent' }) });
                const caption = mediaMessage.caption || "🔄 *Anti-ViewOnce:* Media Reverted Successfully!";

                if (mediaType === 'image') {
                    await sock.sendMessage(chat, { image: buffer, caption: caption }, { quoted: msg });
                } else if (mediaType === 'video') {
                    await sock.sendMessage(chat, { video: buffer, caption: caption }, { quoted: msg });
                }
            } catch (err) { console.log("ViewOnce Error:", err); }
        }

        let body = msg.message.conversation || 
                   msg.message.extendedTextMessage?.text || 
                   msg.message.imageMessage?.caption || 
                   msg.message.videoMessage?.caption || '';

        body = body.trim().toLowerCase();

        if (body) console.log(`📩 [LOG] Message in ${chat}: "${body}"`);

        // Bot Control Switches
        if (body === 'active') {
            isBotActive = true;
            await sock.sendMessage(chat, { text: "✅ Bot has been successfully turned ON." });
            return;
        }
        if (body === 'stop bot' || body === 'botpause') {
            isBotActive = false;
            await sock.sendMessage(chat, { text: "🛑 Bot has been paused/stopped." });
            return;
        }

        if (!isBotActive) return;

        // 3. ✨ ALL TYPE RANDOM EMOJI REACTION ON ALL RECEIVED MESSAGES
        if (!msg.key.fromMe && !isViewOnce) {
            try {
                const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '✨', '💯', '👑'];
                const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];
                await sock.sendMessage(chat, { react: { text: randomEmoji, key: msg.key } });
            } catch (err) { console.log(err); }
        }

        // 4. 🦹 STICKER AND BAD CONTENT REMOVE FOR EVERYONE
        const isSticker = msg.message.stickerMessage;
        const hasBadWord = badWords.some(word => body.includes(word));
        
        if (isGroup && (isSticker || hasBadWord)) {
            try {
                const groupMetadata = await sock.groupMetadata(chat);
                const groupAdmins = groupMetadata.participants.filter(p => p.admin !== null).map(p => p.id);
                if (!groupAdmins.includes(sender)) { // Admins are immune
                    await sock.sendMessage(chat, { delete: msg.key }); // Remove for everyone
                    return;
                }
            } catch (err) { console.log(err); }
        }

        // 5. 🔗 DETECT LINK, REMOVE LINK FOR EVERYONE & KICK
        if (isGroup && (body.includes('http://') || body.includes('https://') || body.includes('www.'))) {
            try {
                const groupMetadata = await sock.groupMetadata(chat);
                const groupAdmins = groupMetadata.participants.filter(p => p.admin !== null).map(p => p.id);
                if (!groupAdmins.includes(sender)) {
                    await sock.sendMessage(chat, { delete: msg.key }); // Delete message
                    await sock.groupParticipantsUpdate(chat, [sender], "remove"); // Kick member
                    return;
                }
            } catch (err) { console.log(err); }
        }

        // 6. 📢 .tagall COMMAND (Mentions all members in a single line context)
        if (isGroup && body === '.tagall') {
            try {
                const groupMetadata = await sock.groupMetadata(chat);
                let mentionText = "📢 *Group Tag:* ";
                let mentions = [];
                for (let mem of groupMetadata.participants) {
                    mentionText += `@${mem.id.split('@')[0]} `;
                    mentions.push(mem.id);
                }
                await sock.sendMessage(chat, { text: mentionText, mentions: mentions });
            } catch (err) { console.log(err); }
            return;
        }

        // 7. 🥾 .kick COMMAND (Reply to a message)
        if (isGroup && body === '.kick') {
            try {
                const quotedMessage = msg.message.extendedTextMessage?.contextInfo;
                const targetUser = quotedMessage?.participant;
                if (!targetUser) {
                    await sock.sendMessage(chat, { text: "❌ Please reply to a member's message with *.kick*" });
                    return;
                }
                await sock.groupParticipantsUpdate(chat, [targetUser], "remove");
                await sock.sendMessage(chat, { text: `🥾 Removed successfully.` });
            } catch (err) { console.log(err); }
            return;
        }

        // 8. ➕ .add COMMAND (Accepts 03xxxx or 923xxxx formats)
        if (isGroup && body.startsWith('.add ')) {
            try {
                let inputNum = body.replace('.add ', '').trim();
                // Formats logic handling (03xxxx to 923xxxx conversion)
                if (inputNum.startsWith('0')) {
                    inputNum = '92' + inputNum.substring(1);
                } else if (!inputNum.startsWith('92') && inputNum.length === 10) {
                    inputNum = '92' + inputNum;
                }
                const formattedUser = inputNum + '@s.whatsapp.net';
                await sock.groupParticipantsUpdate(chat, [formattedUser], "add");
                await sock.sendMessage(chat, { text: `➕ @${inputNum} Added to the group!`, mentions: [formattedUser] });
            } catch (err) { 
                await sock.sendMessage(chat, { text: "❌ Failed to add member. Check number or bot permission." });
            }
            return;
        }
    });

    // 9. 🔥 FIRE EMOJI REACTION DETECTION (DELETE FOR EVERYONE)
    sock.ev.on('messages.reaction', async (reactions) => {
        if (!isBotActive) return;
        for (const reaction of reactions) {
            if (reaction.reaction?.text === '🔥') {
                try {
                    // Triggers delete action for everyone on fire reaction
                    await sock.sendMessage(reaction.key.remoteJid, { delete: reaction.key });
                } catch (err) { console.log(err); }
            }
        }
    });
}

// =========================================================
// ⚙️ INTERACTIVE TERMINAL INPUT (Handles any format input)
// =========================================================
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log("\n[ SYSTEM INITIALIZED ]\n");
rl.question('📱 Please enter your WhatsApp number (e.g., 03XXXXXXXX or 923XXXXXXXXX): ', (number) => {
    let cleanedNumber = number.replace(/[^0-9]/g, '');
    if (cleanedNumber.startsWith('0')) {
        cleanedNumber = '92' + cleanedNumber.substring(1);
    }
    if (cleanedNumber.length < 10) {
        console.log("❌ Invalid number. Please restart project.");
        rl.close();
    } else {
        startBot(cleanedNumber);
        rl.close();
    }
});
