import mongoose from 'mongoose';
import { connectMongo, seedUsers, authRedis, execRedis, inspectRedis, subRedis, replicaRedis } from './db.js';

await connectMongo();
await seedUsers();
await mongoose.disconnect();
for (const r of [authRedis, execRedis, inspectRedis, subRedis, replicaRedis].filter(Boolean)) r.disconnect();
console.log('seed done');
