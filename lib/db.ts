import mongoose from "mongoose";

/**
 * Global is used here to maintain a cached connection across hot reloads
 * in development. This prevents connections growing exponentially
 * during API Route usage.
 */
declare global {
  var mongooseCache: {
    conn: typeof mongoose | null;
    promise: Promise<typeof mongoose> | null;
    isConnected: boolean;
  };
}

let cached = global.mongooseCache;

if (!cached) {
  cached = global.mongooseCache = { conn: null, promise: null, isConnected: false };
}

export async function connectToDatabase(): Promise<{ isConnected: boolean; error?: string }> {
  const MONGODB_URI = process.env.MONGODB_URI;

  if (!MONGODB_URI || MONGODB_URI.includes("<db_password>")) {
    return {
      isConnected: false,
      error: "MONGODB_URI is missing or still contains the <db_password> placeholder.",
    };
  }

  if (cached.conn) {
    return { isConnected: true };
  }

  if (!cached.promise) {
    const opts = {
      bufferCommands: false,
      serverSelectionTimeoutMS: 5000,
    };

    cached.promise = mongoose.connect(MONGODB_URI, opts).then((mongooseInstance) => {
      cached.isConnected = true;
      return mongooseInstance;
    });
  }

  try {
    cached.conn = await cached.promise;
    cached.isConnected = true;
    return { isConnected: true };
  } catch (e: any) {
    cached.promise = null;
    cached.isConnected = false;
    console.error("Failed to connect to MongoDB:", e.message);
    return { isConnected: false, error: e.message };
  }
}

export function getDatabaseUnavailableMessage(error?: string): string {
  if (error?.includes("<db_password>")) {
    return "The server's MONGODB_URI still contains <db_password>. Set a valid MongoDB Atlas URI in Vercel and redeploy.";
  }
  return "The shared database is unavailable. Check the server's MONGODB_URI and MongoDB Atlas network access.";
}
