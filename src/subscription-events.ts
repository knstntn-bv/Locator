export interface SubscriptionEvent {
  event_kind?: 'personal' | 'general';
  organizer_id: string | null;
  creator_id: string;
}

export function subscriptionPublisher(event: SubscriptionEvent): string | null {
  return event.organizer_id;
}
