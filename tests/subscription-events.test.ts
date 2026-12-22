import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionPublisher } from '../src/subscription-events.ts';

test('subscriptions use only organizers regardless of event kind or creator', () => {
  assert.equal(subscriptionPublisher({event_kind:'personal',organizer_id:'organizer',creator_id:'creator'}),'organizer');
  assert.equal(subscriptionPublisher({event_kind:'general',organizer_id:'organizer',creator_id:'creator'}),'organizer');
  assert.equal(subscriptionPublisher({event_kind:'personal',organizer_id:null,creator_id:'creator'}),null);
  assert.equal(subscriptionPublisher({event_kind:'general',organizer_id:null,creator_id:'followed-creator'}),null);
  const following = new Set(['followed']);
  for (const event_kind of ['personal', 'general'] as const) {
    assert.equal(following.has(subscriptionPublisher({event_kind,organizer_id:null,creator_id:'followed'}) ?? ''),false);
    assert.equal(following.has(subscriptionPublisher({event_kind,organizer_id:'other',creator_id:'followed'}) ?? ''),false);
    assert.equal(following.has(subscriptionPublisher({event_kind,organizer_id:'followed',creator_id:'other'}) ?? ''),true);
  }
});
