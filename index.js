require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const https = require('https');
const express = require('express');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;
const token = process.env.BOT_TOKEN;

const bot = new TelegramBot(token, { polling: false });

const WEBHOOK_URL = `https://oson-fayluzbot.onrender.com/bot${token}`;
bot.setWebHook(WEBHOOK_URL).then(() => {
    console.log('Webhook o\'rnatildi:', WEBHOOK_URL);
}).catch(err => console.log('Webhook xatosi:', err.message));

app.use(express.json());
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

const MAIN_MENU = {
    keyboard: [
        [{ text: '🔄 Faylni o\'zgartirish' }, { text: '📋 Formatlar ro\'yxati' }],
        [{ text: '📤 Botni ulashish' }, { text: 'ℹ️ Bot haqida' }]
    ],
    resize_keyboard: true,
    persistent: true
};

bot.setMyCommands([
    { command: '/boshlash', description: 'Botni ishga tushirish' },
    { command: '/tur_ozgartirish', description: 'Fayl turini o\'zgartirish' },
    { command: '/botni_ulashish', description: 'Botni do\'stlarga ulashish' },
    { command: '/formatlar', description: 'Qo\'llab-quvvatlanadigan formatlar' },
    { command: '/haqida', description: 'Bot haqida ma\'lumot' }
]);

const users = new Map();
const FORMATS = ['DOC','DOCX','PDF','PPT','PPTX','XLS','XLSX','JPG','PNG','WEBP','MP4','MP3','TXT'];

function getFormatsKeyboard(action) {
    const buttons = FORMATS.map(f => ({ text: f, callback_data: `${action}_${f.toLowerCase()}` }));
    const rows = [];
    for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));
    if (action === 'from') rows.push([{ text: '📂 Istalgan tur', callback_data: 'from_any' }]);
    return { inline_keyboard: rows };
}
