import { Telegraf, Markup, Context } from 'telegraf';
import { message } from 'telegraf/filters';
import User from '../models/User';
import MessageModel from '../models/Message';

if (!process.env.BOT_TOKEN) {
  throw new Error('BOT_TOKEN is missing');
}
if (!process.env.ADMIN_ID) {
  throw new Error('ADMIN_ID is missing');
}

export const bot = new Telegraf(process.env.BOT_TOKEN);
const ADMIN_ID = parseInt(process.env.ADMIN_ID, 10);

// Simple in-memory state management (can be moved to DB or Redis for scale)
const userStates = new Map<number, 'cv' | 'question'>();

bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const username = ctx.from.username;
  const firstName = ctx.from.first_name;
  const lastName = ctx.from.last_name;

  try {
    // Upsert User
    await User.findOneAndUpdate(
      { telegramId: userId },
      { telegramId: userId, firstName, lastName, username },
      { upsert: true, returnDocument: 'after' }
    );

    await ctx.reply(
      'Salom! Botimizga xush kelibsiz. Quyidagi menudan kerakli bo\'limni tanlang:',
      Markup.keyboard([
        ['📄 CV yuborish', '❓ Savol berish']
      ]).resize()
    );
  } catch (error) {
    console.error('Error in /start command:', error);
    await ctx.reply('Xatolik yuz berdi. Iltimos qaytadan urinib ko\'ring.');
  }
});

bot.hears('📄 CV yuborish', async (ctx) => {
  if (ctx.from.id === ADMIN_ID) return; // Admin shouldn't use user commands basically
  userStates.set(ctx.from.id, 'cv');
  await ctx.reply('Iltimos, CV faylingizni (PDF yoki DOCX formatida) yuboring:');
});

bot.hears('❓ Savol berish', async (ctx) => {
  if (ctx.from.id === ADMIN_ID) return;
  userStates.set(ctx.from.id, 'question');
  await ctx.reply('Savolingizni yozib yuboring, adminlarimiz tez orada javob berishadi:');
});

// Admin is replying to a forwarded message
bot.on(message('text'), async (ctx, next) => {
  const userId = ctx.from.id;

  if (userId === ADMIN_ID && ctx.message.reply_to_message) {
    // Admin replied to some message
    const replyToId = ctx.message.reply_to_message.message_id;

    // Find who originally sent this message by looking at our DB
    try {
      const originalMessage = await MessageModel.findOne({ botMessageId: replyToId });
      if (originalMessage) {
        // Send admin's reply back to the user
        await ctx.telegram.sendMessage(
          originalMessage.userTelegramId,
          `👨‍💻 Admin javobi:\n\n${ctx.message.text}`
        );
        await ctx.reply('✅ Javobingiz foydalanuvchiga muvaffaqiyatli yuborildi.');
      } else {
        await ctx.reply('⚠️ Bu xabar bazadan topilmadi. Balki bu eski xabardir yoki bot orqali kelmagandir.');
      }
    } catch (err) {
      console.error('Error replying admin to user:', err);
      await ctx.reply('Xatolik yuz berdi :(');
    }
    return;
  }

  return next();
});

// User sending texts as question or regular texts
bot.on(message('text'), async (ctx) => {
  const userId = ctx.from.id;
  if (userId === ADMIN_ID) return; // Admin texts that are not replies do nothing

  const state = userStates.get(userId);
  if (state === 'question') {
    // Forward to Admin
    try {
      const forwardedMsg = await ctx.forwardMessage(ADMIN_ID);
      
      // Save mapping in DB
      await MessageModel.create({
        userTelegramId: userId,
        botMessageId: forwardedMsg.message_id, // The message id in the admin's chat
        messageType: 'question'
      });

      userStates.delete(userId); // clear state
      await ctx.reply('✅ Savolingiz adminga yuborildi. Javobini kutamiz.');
    } catch (err) {
      console.error('Error forwarding question:', err);
      await ctx.reply('Xatolik yuz berdi. Adminga xabar bormadi.');
    }
  } else {
    // Unknown state
    await ctx.reply('Iltimos, quyidagi tugmalardan birini tanlang:', Markup.keyboard([
      ['📄 CV yuborish', '❓ Savol berish']
    ]).resize());
  }
});

// User sending documents (CV)
bot.on(message('document'), async (ctx) => {
  const userId = ctx.from.id;
  if (userId === ADMIN_ID) return;

  const state = userStates.get(userId);
  if (state === 'cv') {
    try {
      const forwardedMsg = await ctx.forwardMessage(ADMIN_ID);

      await MessageModel.create({
        userTelegramId: userId,
        botMessageId: forwardedMsg.message_id,
        messageType: 'cv'
      });

      userStates.delete(userId); // clear state
      await ctx.reply('✅ CV yuborildi. Rahmat!');
    } catch (err) {
      console.error('Error forwarding CV:', err);
      await ctx.reply('Xatolik yuz berdi. CV qabul qilinmadi.');
    }
  } else {
    await ctx.reply('Iltimos, avval "📄 CV yuborish" tugmasini bosing.');
  }
});
