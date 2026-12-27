import { getDb, seedIfEmpty } from './db.js';
import { ensureDemoUser } from './auth.js';

const db = getDb();
const counts = seedIfEmpty(db, true);
ensureDemoUser();
console.log(`Seeded Twiggy database: ${counts.restaurants} restaurants, ${counts.dishes} dishes, demo user demo@twiggy.in ready.`);
