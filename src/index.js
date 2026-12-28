import { accounts } from './accounts.js';
import { details, positions, activities } from './reads.js';

export const listAccounts = accounts.call;
export const getAccount = details.call;
export const listPositions = positions.call;
export const listActivities = activities.call;
export { demo } from './accounts.js';
export { createPaperClient } from './paper.js';
