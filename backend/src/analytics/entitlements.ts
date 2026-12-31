import type { Subscription } from '../types.js';

export function checkSeatLimit(subscription: Subscription, currentUserCount: number): {
  allowed: boolean;
  reason?: string;
} {
  if (currentUserCount >= subscription.seatLimit) {
    return {
      allowed: false,
      reason: `Seat limit reached (${currentUserCount}/${subscription.seatLimit}). Upgrade plan to add more users.`,
    };
  }
  return { allowed: true };
}

export function checkBoardLimit(subscription: Subscription, currentBoardCount: number): {
  allowed: boolean;
  reason?: string;
} {
  if (currentBoardCount >= subscription.boardLimit) {
    return {
      allowed: false,
      reason: `Board limit reached (${currentBoardCount}/${subscription.boardLimit}). Upgrade plan to add more boards.`,
    };
  }
  return { allowed: true };
}

export function consumeAiCredit(subscription: Subscription, credits = 1): {
  allowed: boolean;
  reason?: string;
} {
  if (subscription.aiCreditsUsed + credits > subscription.aiCreditLimit) {
    return {
      allowed: false,
      reason: `AI credit limit reached (${subscription.aiCreditsUsed}/${subscription.aiCreditLimit}).`,
    };
  }
  subscription.aiCreditsUsed += credits;
  return { allowed: true };
}
