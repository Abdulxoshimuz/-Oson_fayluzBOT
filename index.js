require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const https = require('https');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
    res.send('Bot is running on Render!');
});

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

const token = process.env.BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });

process.on('unhandledRejection', (error) => {
    console.log('Unhandled Rejection:', error.message || error);
});

bot.on('polling_error', (error) => console.log('Polling Error:', error));

let botUsername = '';
bot.getMe().then(info => {
    botUsername = info.username;
}).catch(err => {
    console.log('GetMe Error (Token noto\'g\'ri bo\'lishi mumkin):', err);
});

bot.setMyCommands([
    { command: '/boshlash', description: 'Botni ishga tushirish' },
    { command: '/tur_ozgartirish', description: 'Fayl turini o\'zgartirish' },
    { command: '/botni_ulashish', description: 'Botni do\'stlarga ulashish' }
]);

const users = new Map();

const FORMATS = ['DOC', 'DOCX', 'PDF', 'PPT', 'PPTX', 'XLS', 'XLSX', 'JPG', 'PNG', 'MP4', 'MP3', 'TXT'];

function getFormatsKeyboard(action) {
    const buttons = FORMATS.map(f => ({ text: f, callback_data: `${action}_${f.toLowerCase()}` }));
    const inline_keyboard = [];
    for (let i = 0; i < buttons.length; i += 3) {
        inline_keyboard.push(buttons.slice(i, i + 3));
    }
    if (action === 'from') {
        inline_keyboard.push([{ text: 'Istalgan tur', callback_data: 'from_any' }]);
    }
    return { inline_keyboard };
}

bot.onText(/\/(start|boshlash|tur_ozgartirish)/, (msg) => {
    const chatId = msg.chat.id;
    users.set(chatId, { step: 'WAITING_FOR_FROM', fromType: null, toType: null, pendingFile: null });
    
    bot.sendMessage(chatId, 'Qaysi fayl turidan o\'zgartirmoqchisiz?', {
        reply_markup: getFormatsKeyboard('from')
    });
});

bot.onText(/\/botni_ulashish/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, "📁 *Oson Fayl Bot* - barcha turdagi fayllarni osonlik bilan boshqa formatlarga aylantirish vositasi!\n\nDo'stlaringizga ham bu qulaylikni ulashing:", {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [
                [{ text: "📤 Do'stlarga ulashish", url: `https://t.me/share/url?url=https://t.me/${botUsername}&text=Kiritilgan%20fayllarni%20hohlagan%20formatga%20o%27giramiz!` }]
            ]
        }
    });
});

bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;
    const user = users.get(chatId) || { step: 'WAITING_FOR_FROM' };

    if (data.startsWith('from_')) {
        const type = data.split('_')[1];
        user.fromType = type;
        user.step = 'WAITING_FOR_TO';
        users.set(chatId, user);

        try {
            await bot.editMessageText(`Siz **${type.toUpperCase()}** formatini tanladingiz.\n\nEndi qaysi formatga o'zgartirmoqchisiz?`, {
                chat_id: chatId,
                message_id: query.message.message_id,
                parse_mode: 'Markdown',
                reply_markup: getFormatsKeyboard('to')
            });
        } catch (e) {
            console.log("editMessage xatosi (Bir xil tugma 2 marta bosilgan):", e.response?.body?.description);
        }
    } else if (data.startsWith('to_')) {
        const type = data.split('_')[1];
        user.toType = type;
        user.step = 'WAITING_FOR_FILE';
        users.set(chatId, user);

        try {
            await bot.editMessageText(`Ajoyib! Endi menga o'zgartirilishi kerak bo'lgan faylni yuboring.`, {
                chat_id: chatId,
                message_id: query.message.message_id
            });
        } catch (e) {
            console.log("editMessage xatosi (Bir xil tugma 2 marta bosilgan):", e.response?.body?.description);
        }
    } else if (data === 'restart') {
        user.step = 'WAITING_FOR_FROM';
        user.fromType = null;
        user.toType = null;
        user.pendingFile = null;
        users.set(chatId, user);
        
        await bot.sendMessage(chatId, 'Boshidan boshlaymiz. Qaysi fayl turidan o\'zgartirmoqchisiz?', {
            reply_markup: getFormatsKeyboard('from')
        });
    } else if (data === 'auto_convert') {
        if (user.pendingFile) {
            await startConversion(chatId, user, user.pendingFile.fileId, user.pendingFile.fileName);
        }
    }
    
    bot.answerCallbackQuery(query.id);
});

bot.on('message', async (msg) => {
    if (msg.text && msg.text.startsWith('/')) return;

    const chatId = msg.chat.id;
    const user = users.get(chatId);

    if (!user || user.step !== 'WAITING_FOR_FILE') {
        return bot.sendMessage(chatId, "Iltimos, avval /boshlash yoki /tur_ozgartirish buyrug'ini bering va formatlarni tanlang.");
    }

    let fileId, fileName;

    if (msg.document) {
        fileId = msg.document.file_id;
        fileName = msg.document.file_name;
    } else if (msg.photo) {
        fileId = msg.photo[msg.photo.length - 1].file_id;
        fileName = 'photo.jpg';
    } else if (msg.video) {
        fileId = msg.video.file_id;
        fileName = msg.video.file_name || 'video.mp4';
    } else if (msg.audio) {
        fileId = msg.audio.file_id;
        fileName = msg.audio.file_name || 'audio.mp3';
    } else {
        return bot.sendMessage(chatId, "Bunday fayl turi qo'llab-quvvatlanmaydi. Iltimos, fayl yuboring.");
    }

    const extMatch = fileName ? fileName.match(/\.([^.]+)$/) : null;
    const fileExt = extMatch ? extMatch[1].toLowerCase() : '';

    if (user.fromType !== 'any' && fileExt !== user.fromType) {
        user.pendingFile = { fileId, fileName };
        users.set(chatId, user);

        const text = `Siz noto'g'ri fayl turini ulashdingiz, siz bu fayl turini ${fileExt.toUpperCase()} tanlang yoki men o'zim shu fayl turini bosay!`;
        const keyboard = {
            inline_keyboard: [
                [{ text: "Fayl turini qaytadan tanlayman", callback_data: 'restart' }],
                [{ text: "Bu turni o'zing tanla va aylantirib ber", callback_data: 'auto_convert' }]
            ]
        };

        return bot.sendMessage(chatId, text, { reply_markup: keyboard });
    }

    await startConversion(chatId, user, fileId, fileName);
});

async function startConversion(chatId, user, fileId, fileName) {
    const toType = user.toType;
    let baseName = fileName ? fileName.replace(/\.[^/.]+$/, "") : "yangi_fayl";
    
    bot.sendMessage(chatId, "⏳ Fayl o'zgartirilmoqda, iltimos kuting...");

    try {
        const fileLink = await bot.getFileLink(fileId);
        
        https.get(fileLink, (response) => {
            let data = [];
            
            response.on('data', (chunk) => {
                data.push(chunk);
            });
            
            response.on('end', async () => {
                const buffer = Buffer.concat(data);
                const newFileName = `${baseName}.${toType}`;
                
                await bot.sendDocument(chatId, buffer, {
                    caption: "✅ Faylingiz tayyor!"
                }, {
                    filename: newFileName,
                    contentType: 'application/octet-stream'
                });

                bot.sendMessage(chatId, "Fayl muvaffaqiyatli saqlandi!", {
                    reply_markup: {
                        inline_keyboard: [
                            [
                                { text: "🔁 Boshqa faylni o'zgartirish", callback_data: 'restart' },
                                { text: "🔗 Botni ulashish", url: `https://t.me/share/url?url=https://t.me/${botUsername}&text=Kiritilgan%20fayllarni%20hohlagan%20formatga%20o%27giramiz!` }
                            ]
                        ]
                    }
                });

                users.delete(chatId);
            });
        }).on("error", (err) => {
            console.error(err);
            bot.sendMessage(chatId, "Faylni yuklashda xatolik yuz berdi.");
        });
        
    } catch (error) {
        console.error(error);
        bot.sendMessage(chatId, "Xatolik yuz berdi, fayl hajmi juda katta bo'lishi mumkin.");
    }
}

console.log("Bot muvaffaqiyatli ishga tushdi!");
