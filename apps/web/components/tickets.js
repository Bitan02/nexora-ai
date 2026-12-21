export const TICKET_STATUS = { open: ['warning', 'Open'], answered: ['success', 'Answered'], closed: ['default', 'Closed'] };
export const PRIORITY = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const TICKET_CATEGORIES = ['question', 'problem', 'billing', 'refund', 'complaint', 'other'];
export const titled = (s) => s[0].toUpperCase() + s.slice(1);
