const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const { Boom } = require("@hapi/boom");
const fs = require("fs");

async function startBot() {
    console.log("📡 Initializing WhatsApp Connection Module...");

    // 📂 1. Session state ko permanent folder mein save rakhna taake automatic reconnect ho sake
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();

    // ⚙️ WhatsApp Socket Configuration
    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: true, // Agar session expire ho jaye tabhi terminal par QR aaye
        auth: state,            // 🔐 Recent connected WhatsApp session load karne ke liye
        browser: ["Termux Bot", "Chrome", "1.0.0"],
        syncFullHistory: false
    });

    // 💾 Credential updates ko har dafa automatic local memory mein update rakhna
    sock.ev.on('creds.update', saveCreds);

    // 🔄 2. Auto-Reconnect Check Logic (Disconnect hone par automatic pair karna)
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        
        if (connection === 'close') {
            // Check karna ke net ki wajah sa disconnect hua ya user ne logout kiya
            const shouldReconnect = (lastDisconnect.error instanceof Boom) ? 
                lastDisconnect.error.output.statusCode !== DisconnectReason.loggedOut : true;
            
            console.log('⚠️ Connection Interrupted! Code:', lastDisconnect.error?.output?.statusCode);
            console.log('🔄 Attempting to auto-reconnect to your recent WhatsApp status:', shouldReconnect);
            
            // 🔥 Agar khud logout nahi kiya, toh bina pair code ke 5 seconds baad auto-connect trigger hoga
            if (shouldReconnect) {
                setTimeout(() => {
                    startBot(); 
                }, 5000);
            } else {
                console.log('❌ Session Logged Out! Please scan QR or pair again manually.');
            }
        } else if (connection === 'open') {
            console.log('✅ Connected successfully! Bot aapke recent WhatsApp par automatic active ho chuka hai.');
        }
    });

    // 💬 3. Incoming Messages Handling Block
    sock.ev.on('messages.upsert', async (chatUpdate) => {
        try {
            const mec = chatUpdate.messages[0];
            if (!mec.message) return;
            if (mec.key.fromMe) return; // Khud ke messages par bot respond nahi karega

            const chat = mec.key.remoteJid;
            const isGroup = chat.endsWith('@g.us');
            
            // Message text extract karna
            const type = Object.keys(mec.message)[0];
            let body = (type === 'conversation') ? mec.message.conversation : 
                       (type === 'extendedTextMessage') ? mec.message.extendedTextMessage.text : '';
            
            body = body.toLowerCase().trim();

            // ➕ .add COMMAND (Safely Adds Members without Alt/Pair Errors)
            if (isGroup && body.startsWith('.add ')) {
                let inputNum = body.replace('.add ', '').trim();
                
                // Number settings configuration (03xx to 923xx prefix format)
                if (inputNum.startsWith('0')) {
                    inputNum = '92' + inputNum.substring(1);
                } else if (!inputNum.startsWith('92') && inputNum.length === 10) {
                    inputNum = '92' + inputNum;
                }
                
                const formattedUser = inputNum + '@s.whatsapp.net';
                
                try {
                    await sock.groupParticipantsUpdate(chat, [formattedUser], "add");
                    await sock.sendMessage(chat, { text: `➕ Added successfully: @${inputNum}`, mentions: [formattedUser] });
                } catch (err) {
                    await sock.sendMessage(chat, { text: "❌ Member ko add nahi kiya ja saka. Privacy check karein ya group admin settings check karein." });
                }
                return;
            }

            // 👋 Simple Ping Command Test
            if (body === '.ping') {
                await sock.sendMessage(chat, { text: '🏓 Pong! Bot is fully active and connected.' });
            }

        } catch (error) {
            console.log("Message Handling Error:", error);
        }
    });
}

// Bot trigger execution
startBot();
