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
const userStates = new Map<number, 'cv' | 'question' | string>();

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

// Admin is replying to a forwarded message - Deprecated in favor of the callback button
bot.on(message('text'), async (ctx, next) => {
  const userId = ctx.from.id;

  if (userId === ADMIN_ID && ctx.message.reply_to_message) {
    // Check if admin is replying to our newly formatted custom message instead of forwardMessage
    const replyMsg = ctx.message.reply_to_message as any;
    const replyText = replyMsg.text || replyMsg.caption;
    // We expect the text to contain the User ID to reply to.
    // E.g., "Yangi Savol!\nFoydalanuvchi ID: 123456\n...."
    if (replyText && replyText.includes('Foydalanuvchi ID:')) {
       const match = replyText.match(/Foydalanuvchi ID:\s*(\d+)/);
       if (match && match[1]) {
           const targetUserId = parseInt(match[1], 10);
           try {
              await ctx.telegram.sendMessage(
                targetUserId,
                `👨‍💻 Admin javobi:\n\n${ctx.message.text}`
              );
              await ctx.reply('✅ Javobingiz foydalanuvchiga muvaffaqiyatli yuborildi.');
           } catch (err) {
              console.error('Error sending reply to user directly:', err);
              await ctx.reply('Xatolik: foydalanuvchiga xabar yuborib bo\'lmadi. Botni bloklagan bo\'lishi mumkin.');
           }
           return;
       }
    }
  }

  // Handle admin state if they clicked 'Javob berish' button
  if (userId === ADMIN_ID && userStates.get(ADMIN_ID) === 'admin_replying') {
    return next(); // This is handled below after states logic
  }

  return next();
});

// Admin state handler for text messages
bot.on(message('text'), async (ctx, next) => {
   const userId = ctx.from.id;
   if (userId === ADMIN_ID) {
       const stateText = userStates.get(ADMIN_ID) as string;
       if (stateText && stateText.startsWith('admin_replying_')) {
           const targetUserId = parseInt(stateText.replace('admin_replying_', ''), 10);
           
           try {
              await ctx.telegram.sendMessage(
                targetUserId,
                `👨‍💻 Admin javobi:\n\n${ctx.message.text}`
              );
              await ctx.reply(`✅ Javob muvaffaqiyatli yuborildi (User ID: ${targetUserId}).`);
           } catch (err) {
              console.error('Error replying admin to user via state:', err);
              await ctx.reply('Xatolik: foydalanuvchiga xabar yuborib bo\'lmadi.');
           } finally {
              userStates.delete(ADMIN_ID);
           }
           return;
       }
   }
   return next();
});

// User sending texts as question or regular texts
bot.on(message('text'), async (ctx) => {
  const userId = ctx.from.id;
  if (userId === ADMIN_ID) return; // Admin texts that are not replies do nothing

  const state = userStates.get(userId);
  if (state === 'question') {
    // Send to Admin with explicit data
    try {
      const dbUser = await User.findOne({ telegramId: userId });
      const userInfo = `${ctx.from.first_name} ${ctx.from.last_name || ''} (@${ctx.from.username || 'username_yoq'})`;

      const adminMsg = await ctx.telegram.sendMessage(
          ADMIN_ID,
          `❓ <b>Yangi Savol!</b>\n\n<b>Foydalanuvchi:</b> ${userInfo}\n<b>Foydalanuvchi ID:</b> ${userId}\n\n<b>Savol:</b>\n${ctx.message.text}`,
          {
              parse_mode: 'HTML',
              reply_markup: {
                  inline_keyboard: [[
                      { text: '✉️ Javob berish', callback_data: `reply_${userId}` }
                  ]]
              }
          }
      );
      
      // Save mapping in DB
      await MessageModel.create({
        userTelegramId: userId,
        botMessageId: adminMsg.message_id, 
        messageType: 'question'
      });

      userStates.delete(userId); // clear state
      await ctx.reply('✅ Savolingiz adminga yuborildi. Javobini kutamiz.');
    } catch (err) {
      console.error('Error sending question to admin:', err);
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
      const userInfo = `${ctx.from.first_name} ${ctx.from.last_name || ''} (@${ctx.from.username || 'username_yoq'})`;
      
      const adminMsg = await ctx.telegram.sendDocument(
          ADMIN_ID,
          ctx.message.document.file_id,
          {
              caption: `📄 <b>Yangi CV!</b>\n\n<b>Foydalanuvchi:</b> ${userInfo}\n<b>Foydalanuvchi ID:</b> ${userId}`,
              parse_mode: 'HTML',
              reply_markup: {
                  inline_keyboard: [[
                      { text: '✉️ Javob berish', callback_data: `reply_${userId}` }
                  ]]
              }
          }
      );

      await MessageModel.create({
        userTelegramId: userId,
        botMessageId: adminMsg.message_id,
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

// Handle Inline button callback for Admin replying
bot.action(/reply_(\d+)/, async (ctx) => {
    const adminId = ctx.from.id;
    if (adminId !== ADMIN_ID) {
        return ctx.answerCbQuery('Siz admin emassiz!', { show_alert: true });
    }

    const targetUserId = ctx.match[1];
    
    // Set admin state to expecting reply for this specific user
    userStates.set(ADMIN_ID, `admin_replying_${targetUserId}` as any);
    
    await ctx.reply(`Iltimos, foydalanuvchiga (ID: ${targetUserId}) yuboriladigan javob matnini yozing:`, {
        reply_markup: {
            force_reply: true
        }
    });

    await ctx.answerCbQuery();
});
