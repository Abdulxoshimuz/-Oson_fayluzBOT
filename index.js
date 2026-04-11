require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const https = require('https');
const express = require('express');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;
const token = process.env.BOT_TOKEN;

// POLLING — Render restartda webhook avtomatik o'rnatiladi
const bot = new TelegramBot(token, { polling: false });

const WEBHOOK_URL = `https://oson-fayluzbot.onrender.com/bot${token}`;

bot.setWebHook(WEBHOOK_URL).then(() => {
    console.log('Webhook o\'rnatildi:', WEBHOOK_URL);
}).catch(err => console.log('Webhook xatosi:', err.message));

app.use(require('express').json());
app.post(`/bot${token}`, (req, res) => {
    bot.processUpdate(req.body);
    res.sendStatus(200);
});
app.get('/', (req, res) => res.send('Bot is running on Render!'));
app.listen(PORT, () => console.log(`Server port: ${PORT}`));

process.on('unhandledRejection', (e) => console.log('Error:', e.message));
bot.on('webhook_error', (e) => console.log('Webhook err:', e.message));

let botUsername = '';
bot.getMe().then(i => { botUsername = i.username; }).catch(() => {});

bot.setMyCommands([
    { command: '/boshlash', description: 'Botni ishga tushirish' },
    { command: '/tur_ozgartirish', description: 'Fayl turini ozgartirish' },
    { command: '/botni_ulashish', description: 'Botni dostlarga ulashish' }
]);

const users = new Map();
const FORMATS = ['DOC','DOCX','PDF','PPT','PPTX','XLS','XLSX','JPG','PNG','WEBP','MP4','MP3','TXT'];

function getFormatsKeyboard(action) {
    const buttons = FORMATS.map(f => ({ text: f, callback_data: `${action}_${f.toLowerCase()}` }));
    const rows = [];
    for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));
    if (action === 'from') rows.push([{ text: 'Istalgan tur', callback_data: 'from_any' }]);
    return { inline_keyboard: rows };
}

bot.onText(/\/(start|boshlash|tur_ozgartirish)/, (msg) => {
    const chatId = msg.chat.id;
    users.set(chatId, { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null });
    bot.sendMessage(chatId, '👋 *Oson Fayl Botga xush kelibsiz!*\n\nQaysi fayl turidan ozgartirmoqchisiz?', {
        parse_mode: 'Markdown',
        reply_markup: getFormatsKeyboard('from')
    });
});

bot.onText(/\/botni_ulashish/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, `📁 Botni dostlaringizga ulashing:`, {
        reply_markup: { inline_keyboard: [[{ text: "📤 Ulashish", url: `https://t.me/share/url?url=https://t.me/${botUsername}` }]] }
    });
});

bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;
    let user = users.get(chatId) || { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null };

    try {
        if (data.startsWith('from_')) {
            const type = data.split('_')[1];
            user.fromType = type; user.step = 'WAITING_FOR_TO';
            users.set(chatId, user);
            await bot.editMessageText(`*${type.toUpperCase()}* tanlandi. Qaysi formatga ozgartirish kerak?`, {
                chat_id: chatId, message_id: query.message.message_id,
                parse_mode: 'Markdown', reply_markup: getFormatsKeyboard('to')
            });
        } else if (data.startsWith('to_')) {
            const type = data.split('_')[1];
            user.toType = type; user.step = 'WAITING_FOR_FILE';
            users.set(chatId, user);
            await bot.editMessageText('Endi faylni yuboring:', {
                chat_id: chatId, message_id: query.message.message_id
            });
        } else if (data === 'restart') {
            user = { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null };
            users.set(chatId, user);
            await bot.sendMessage(chatId, 'Qaysi fayl turidan ozgartirmoqchisiz?', { reply_markup: getFormatsKeyboard('from') });
        } else if (data === 'auto_convert' && user.pendingFile) {
            await doConvert(chatId, user, user.pendingFile.fileId, user.pendingFile.fileName);
        }
    } catch(e) { console.log('Callback xatosi:', e.message); }
    bot.answerCallbackQuery(query.id);
});

bot.on('message', async (msg) => {
    if (msg.text && msg.text.startsWith('/')) return;
    const chatId = msg.chat.id;
    const user = users.get(chatId);
    if (!user || user.step !== 'WAITING_FOR_FILE') {
        return bot.sendMessage(chatId, "Avval /boshlash buyrug'ini bering.");
    }
    let fileId, fileName;
    if (msg.document) { fileId = msg.document.file_id; fileName = msg.document.file_name; }
    else if (msg.photo) { fileId = msg.photo[msg.photo.length-1].file_id; fileName = 'photo.jpg'; }
    else if (msg.video) { fileId = msg.video.file_id; fileName = msg.video.file_name || 'video.mp4'; }
    else if (msg.audio) { fileId = msg.audio.file_id; fileName = msg.audio.file_name || 'audio.mp3'; }
    else return bot.sendMessage(chatId, "Bunday fayl turi qollab-quvvatlanmaydi.");

    const ext = (fileName.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
    if (user.fromType !== 'any' && ext !== user.fromType) {
        user.pendingFile = { fileId, fileName };
        users.set(chatId, user);
        return bot.sendMessage(chatId, `Fayl turi (${ext.toUpperCase()}) mos kelmadi. Nima qilamiz?`, {
            reply_markup: { inline_keyboard: [
                [{ text: '♻️ Qaytadan tanlash', callback_data: 'restart' }],
                [{ text: '✅ Shu turni qabul qilish', callback_data: 'auto_convert' }]
            ]}
        });
    }
    await doConvert(chatId, user, fileId, fileName);
});

async function doConvert(chatId, user, fileId, fileName) {
    const toType = user.toType;
    const baseName = (fileName || 'fayl').replace(/\.[^/.]+$/, '');
    await bot.sendMessage(chatId, '⏳ Fayl ozgartirilmoqda...');
    try {
        const fileLink = await bot.getFileLink(fileId);
        https.get(fileLink, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', async () => {
                let buf = Buffer.concat(chunks);
                const newName = `${baseName}.${toType}`;
                const imgFmts = ['jpg','jpeg','png','webp','tiff','gif'];
                if (imgFmts.includes(toType)) {
                    try { buf = await sharp(buf).toFormat(toType).toBuffer(); } catch(e) { console.log('Sharp xatosi:', e.message); }
                }
                await bot.sendDocument(chatId, buf, { caption: '✅ Tayyor!' }, { filename: newName, contentType: 'application/octet-stream' });
                await bot.sendMessage(chatId, 'Bajarildi!', {
                    reply_markup: { inline_keyboard: [[{ text: '🔁 Yangi fayl', callback_data: 'restart' }]] }
                });
                users.delete(chatId);
            });
        }).on('error', () => bot.sendMessage(chatId, '❌ Faylni yuklashda xatolik.'));
    } catch(e) {
        bot.sendMessage(chatId, '❌ Xatolik. Fayl juda katta bolishi mumkin (max 20MB).');
    }
}

console.log('Bot tizimi ishga tushirildi!');
