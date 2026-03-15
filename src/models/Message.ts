import mongoose, { Schema, Document } from 'mongoose';

export interface IMessage extends Document {
  userTelegramId: number;
  botMessageId: number; // The message ID sent to admin
  adminMessageId?: number; // The message ID of admin's response
  messageType: 'cv' | 'question';
  createdAt: Date;
}

const MessageSchema = new Schema<IMessage>({
  userTelegramId: { type: Number, required: true },
  botMessageId: { type: Number, required: true, unique: true }, // IMPORTANT: We map bot's forwarded/copied message ID to user
  adminMessageId: { type: Number },
  messageType: { type: String, enum: ['cv', 'question'], required: true },
  createdAt: { type: Date, default: Date.now }
});

export default mongoose.model<IMessage>('Message', MessageSchema);
