import mongoose from "mongoose";
import { env } from "./config/env.js";

const connectDB = async () => {
  try {
    await mongoose.connect(env.MONGODB_URI);
    console.log("MongoDB Connected");
  } catch (error) {
    // message only: the connection error can contain the connection string
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  }
};

export default connectDB;
