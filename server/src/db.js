import mongoose from 'mongoose';

let listenersRegistered = false;

export async function connectDB(uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hq_inventory') {
  const isLocal = uri.includes('127.0.0.1') || uri.includes('localhost');

  if (!listenersRegistered) {
    listenersRegistered = true;
    mongoose.connection.on('disconnected', () => {
      console.warn('[MongoDB] Connection lost. Waiting for driver auto-reconnect...');
    });
    mongoose.connection.on('reconnected', () => {
      console.log('[MongoDB] Connection restored.');
    });
    mongoose.connection.on('error', (err) => {
      console.error('[MongoDB] Connection error:', err.message);
    });
  }

  await mongoose.connect(uri, {
    family: 4, // IPv4 resolution
    maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: isLocal ? 3000 : 8000,
    socketTimeoutMS: 45000,
  });

  console.log(`Connected to MongoDB (${isLocal ? 'Local Instance' : 'Remote Cluster'})`);
}
