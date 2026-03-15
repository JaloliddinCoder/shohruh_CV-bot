import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';


import { bot } from './bot/Bot';

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/cvbot';

// Express routes
app.get('/', (req, res) => {
  res.send('CV Bot is running.');
});

async function startServer() {
  try {
    // 1. Connect MongoDB
    await mongoose.connect(MONGO_URI);
    console.log('✅ Connected to MongoDB');

    // 2. Start Express Server
    app.listen(PORT, () => {
      console.log(`✅ Express server listening on port ${PORT}`);
    });

    // 3. Start Telegraf Bot
    bot.launch(() => {
      console.log('✅ Bot started successfully');
    });

  } catch (error) {
    console.error('❌ Error starting the application:', error);
  }
}

// Enable graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));

startServer();
