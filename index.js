require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const https = require('https');
const express = require('express');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;
const token = process.env.BOT_TOKEN;

const bot = new TelegramBot(token, { polling: false });

const WEBHOOK_URL = `https://oson-fayluzbot.onrender.com/webhook`;
bot.setWebHook(WEBHOOK_URL).then(() => {
    console.log('Webhook o\'rnatildi:', WEBHOOK_URL);
}).catch(err => console.log('Webhook xatosi:', err.message));

app.use(express.json());
app.post('/webhook', (req, res) => {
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

const FORMAT_INFO = {
    'doc':  '📝 Word hujjati — Microsoft Word ilovasida ochiladi va tahrir qilinadi.',
    'docx': '📝 Word hujjati — Word yoki Google Docs da ochiladi.',
    'pdf':  '📄 PDF — Barcha qurilmalarda bir xil ko\'rinadigan fayl. Adobe Reader da ochiladi.',
    'ppt':  '📊 PowerPoint taqdimot — Slaydlar ko\'rsatish uchun ishlatiladi.',
    'pptx': '📊 PowerPoint taqdimoti — Google Slides da ham ochiladi.',
    'xls':  '📈 Excel jadval — Raqamlar va jadvallar bilan ishlash uchun.',
    'xlsx': '📈 Excel jadval — Google Sheets da ham ochiladi.',
    'jpg':  '🖼️ JPG rasm — Keng tarqalgan rasm formati. Har qanday qurilmada ko\'rinadi.',
    'jpeg': '🖼️ JPEG rasm — JPG bilan bir xil, keng tarqalgan format.',
    'png':  '🖼️ PNG rasm — Sifatli rasm, shaffof fon qo\'llab-quvvatlaydi.',
    'webp': '🖼️ WEBP rasm — Kichik hajmli zamonaviy format. Brauzerlar uchun ideal.',
    'mp4':  '🎬 MP4 video — Barcha qurilmalarda ishlaydigan video format.',
    'mp3':  '🎵 MP3 audio — Har qanday musiqa pleerida ishlaydigan format.',
    'txt':  '📃 Matn fayli — Notepad va har qanday matn muharririda ochiladi.',
};

function getFormatsKeyboard(action) {
    const buttons = FORMATS.map(f => ({ text: f, callback_data: `${action}_${f.toLowerCase()}` }));
    const rows = [];
    for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));
    if (action === 'from') rows.push([{ text: '📂 Istalgan tur', callback_data: 'from_any' }]);
    return { inline_keyboard: rows };
}

bot.onText(/\/(start|boshlash)/, (msg) => {
    const chatId = msg.chat.id;
    users.set(chatId, { step: 'IDLE', fromType: null, toType: null, pendingFile: null });
    bot.sendMessage(chatId,
        '👋 *Oson Fayl Botga xush kelibsiz!*\n\n' +
        'Men sizga fayllarni turli formatlarga o\'girishga yordam beraman.\n\n' +
        '📌 *Qila oladigan ishlarim:*\n' +
        '🔄 Faylni o\'zgartirish — rasm, hujjat, audio\n' +
        '📋 Formatlar ro\'yxati — qaysi formatlar mavjud\n' +
        '📤 Botni ulashish — do\'stlarga tavsiya qiling\n\n' +
        'Quyidagi menyudan tanlang 👇',
        { parse_mode: 'Markdown', reply_markup: MAIN_MENU }
    );
});

bot.onText(/\/tur_ozgartirish/, (msg) => startConversionFlow(msg.chat.id));
bot.onText(/\/botni_ulashish/, (msg) => sendShare(msg.chat.id));
bot.onText(/\/haqida/, (msg) => sendAbout(msg.chat.id));
bot.onText(/\/formatlar/, (msg) => {
    const list = FORMATS.map(f => `• ${f}`).join('\n');
    bot.sendMessage(msg.chat.id,
        `📋 *Qo'llab-quvvatlanadigan formatlar:*\n\n${list}`,
        { parse_mode: 'Markdown', reply_markup: MAIN_MENU }
    );
});

bot.on('message', async (msg) => {
    if (msg.text && msg.text.startsWith('/')) return;
    const chatId = msg.chat.id;
    const text = msg.text || '';

    if (text === '🔄 Faylni o\'zgartirish') return startConversionFlow(chatId);
    if (text === '📋 Formatlar ro\'yxati') {
        const list = FORMATS.map(f => `• ${f}`).join('\n');
        return bot.sendMessage(chatId, `📋 *Formatlar:*\n\n${list}`, { parse_mode: 'Markdown', reply_markup: MAIN_MENU });
    }
    if (text === '📤 Botni ulashish') return sendShare(chatId);
    if (text === 'ℹ️ Bot haqida') return sendAbout(chatId);

    const user = users.get(chatId);
    if (!user || user.step !== 'WAITING_FOR_FILE') {
        return bot.sendMessage(chatId, '⬇️ Menyudan tanlang:', { reply_markup: MAIN_MENU });
    }

    let fileId, fileName;
    if (msg.document) { fileId = msg.document.file_id; fileName = msg.document.file_name; }
    else if (msg.photo) { fileId = msg.photo[msg.photo.length-1].file_id; fileName = 'photo.jpg'; }
    else if (msg.video) { fileId = msg.video.file_id; fileName = msg.video.file_name || 'video.mp4'; }
    else if (msg.audio) { fileId = msg.audio.file_id; fileName = msg.audio.file_name || 'audio.mp3'; }
    else return bot.sendMessage(chatId, "Bunday fayl turi qo'llab-quvvatlanmaydi.", { reply_markup: MAIN_MENU });

    const ext = (fileName.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
    if (user.fromType !== 'any' && ext !== user.fromType) {
        user.pendingFile = { fileId, fileName };
        users.set(chatId, user);
        return bot.sendMessage(chatId,
            `⚠️ Yuborgan fayl turi (${ext.toUpperCase()}) mos kelmadi. Nima qilamiz?`,
            { reply_markup: { inline_keyboard: [
                [{ text: '♻️ Qaytadan tanlash', callback_data: 'restart' }],
                [{ text: '✅ Shu turni qabul qilish', callback_data: 'auto_convert' }]
            ]}}
        );
    }
    await doConvert(chatId, user, fileId, fileName);
});

function startConversionFlow(chatId) {
    users.set(chatId, { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null });
    bot.sendMessage(chatId, '📂 Qaysi fayl *turidan* o\'zgartirmoqchisiz?', {
        parse_mode: 'Markdown',
        reply_markup: getFormatsKeyboard('from')
    });
}

function sendShare(chatId) {
    bot.sendMessage(chatId,
        '📁 *Oson Fayl Bot* — fayllarni boshqa formatlarga aylantiring!\n\nDo\'stlarga ulashing:',
        { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [[
            { text: "📤 Do'stlarga ulashish", url: `https://t.me/share/url?url=https://t.me/${botUsername}&text=Fayllarni%20oson%20formatga%20o%27giring!` }
        ]]}}
    );
}

function sendAbout(chatId) {
    bot.sendMessage(chatId,
        'ℹ️ *Oson Fayl Bot haqida*\n\n' +
        `🤖 Nom: @Oson_fayluzBOT\n` +
        `🔄 Vazifa: Fayllarni turli formatlarga o'girish\n` +
        `📦 Formatlar soni: ${FORMATS.length} tur\n` +
        `🆓 Narx: Bepul!\n\n` +
        `_Har qanday fayl yuboring — men o'girib beraman!_`,
        { parse_mode: 'Markdown', reply_markup: MAIN_MENU }
    );
}

bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;
    let user = users.get(chatId) || { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null };
    try {
        if (data.startsWith('from_')) {
            const type = data.split('_')[1];
            user.fromType = type; user.step = 'WAITING_FOR_TO';
            users.set(chatId, user);
            await bot.editMessageText(
                `✅ *${type.toUpperCase()}* tanlandi.\n\nQaysi formatga o'zgartirish kerak?`,
                { chat_id: chatId, message_id: query.message.message_id, parse_mode: 'Markdown', reply_markup: getFormatsKeyboard('to') }
            );
        } else if (data.startsWith('to_')) {
            const type = data.split('_')[1];
            user.toType = type; user.step = 'WAITING_FOR_FILE';
            users.set(chatId, user);
            await bot.editMessageText(
                `📤 Endi faylni yuboring.\n_${user.fromType?.toUpperCase()} → ${type.toUpperCase()}_`,
                { chat_id: chatId, message_id: query.message.message_id, parse_mode: 'Markdown' }
            );
        } else if (data === 'restart') {
            user = { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null };
            users.set(chatId, user);
            await bot.sendMessage(chatId, '📂 Qaysi fayl turidan o\'zgartirmoqchisiz?', { reply_markup: getFormatsKeyboard('from') });
        } else if (data === 'auto_convert' && user.pendingFile) {
            await doConvert(chatId, user, user.pendingFile.fileId, user.pendingFile.fileName);
        }
    } catch(e) { console.log('Callback xatosi:', e.message); }
    bot.answerCallbackQuery(query.id);
});

async function doConvert(chatId, user, fileId, fileName) {
    const toType = user.toType;
    const baseName = (fileName || 'fayl').replace(/\.[^/.]+$/, '');
    await bot.sendMessage(chatId, '⏳ Fayl o\'zgartirilmoqda, kuting...');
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
                    try { buf = await sharp(buf).toFormat(toType).toBuffer(); }
                    catch(e) { console.log('Sharp xatosi:', e.message); }
                }
                const formatDesc = FORMAT_INFO[toType] || `📁 ${toType.toUpperCase()} formatidagi faylingiz tayyor!`;
                await bot.sendDocument(chatId, buf,
                    { caption: `✅ *${newName}* tayyor!\n\n${formatDesc}`, parse_mode: 'Markdown' },
                    { filename: newName, contentType: 'application/octet-stream' }
                );
                await bot.sendMessage(chatId, '🎉 Bajarildi! Yana nima qilsam bo\'ladi?', { reply_markup: MAIN_MENU });
                users.delete(chatId);
            });
        }).on('error', () => bot.sendMessage(chatId, '❌ Faylni yuklashda xatolik.', { reply_markup: MAIN_MENU }));
    } catch(e) {
        bot.sendMessage(chatId, '❌ Xatolik. Fayl hajmi juda katta (max 20MB).', { reply_markup: MAIN_MENU });
    }
}

console.log('Bot tizimi ishga tushirildi!');
