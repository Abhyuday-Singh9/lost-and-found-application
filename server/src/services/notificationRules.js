// Pure mapping: claim event -> notifications (+ optional system chat line). No DB, no sockets.
// Wording is deliberately generic: no names, no aliases, no item details, no answers. Notifications can
// end up in email, so they must be safe to leave in an inbox.
const link = (e) => ({ claim_id: e.claimId, item_id: e.itemId });

function forClaimEvent(e) {
  const out = { notifications: [], system: null };
  const note = (userId, type, title, body) => userId && out.notifications.push({ userId, type, title, body, data: link(e) });

  switch (e.type) {
    case 'claim.submitted':
      note(e.finderId, 'claim.new', 'New claim to review', 'Someone passed the first check for an item you found. Review their answers.');
      break;
    case 'claim.chat_opened':
      note(e.claimantId, 'claim.chat_opened', 'The finder has follow-up questions', 'Open your claim to answer them in chat.');
      break;
    case 'claim.approved':
      note(e.claimantId, 'claim.approved', 'Your claim was approved', 'The finder confirmed you as the owner. The handover comes next.');
      out.system = { text: 'The finder approved this claim.', senderId: e.finderId };
      break;
    case 'claim.rejected':
      note(
        e.claimantId,
        'claim.rejected',
        'Your claim was declined',
        e.reason === 'item_claimed_by_other' ? 'This item was matched to another claim.' : 'The finder declined your claim.',
      );
      out.system = { text: 'This claim was declined.', senderId: e.finderId };
      break;
    case 'claim.cancelled':
      note(e.finderId, 'claim.cancelled', 'A claim was withdrawn', 'A claimant withdrew their claim on your item.');
      out.system = { text: 'The claimant withdrew this claim.', senderId: e.claimantId };
      break;
    case 'claim.expired':
      if (String(e.reason || '').startsWith('handover_')) {
        // Phase 7: the handover never happened (nobody came / nothing was arranged).
        note(e.finderId, 'handover.expired', 'The handover expired', 'The handover for your item was not completed in time. The item is open again.');
        note(e.claimantId, 'handover.expired', 'The handover expired', 'The handover for your claim was not completed in time.');
        out.system = { text: 'The handover expired.', senderId: e.finderId };
        break;
      }
      note(e.finderId, 'claim.expired', 'A claim expired', 'A claim on your item expired because nobody responded in time.');
      note(e.claimantId, 'claim.expired', 'Your claim expired', 'Your claim expired because nobody responded in time.');
      out.system = { text: 'This claim expired.', senderId: e.finderId };
      break;
    // ---- Phase 7: handover ----
    case 'handover.scheduled':
      note(e.claimantId, 'handover.scheduled', 'Your handover is arranged', 'The finder arranged the handover. Open your claim to see where and when, and to get your one-time code.');
      out.system = { text: 'The finder arranged the handover.', senderId: e.finderId };
      break;
    case 'handover.reissued':
      note(e.claimantId, 'handover.reissued', 'New handover code', 'The finder issued a new code. Open your claim to see it.');
      out.system = { text: 'The finder issued a new handover code.', senderId: e.finderId };
      break;
    case 'handover.locked':
      note(e.finderId, 'handover.locked', 'Handover code locked', 'Too many wrong codes were entered. Issue a new code to continue.');
      note(e.claimantId, 'handover.locked', 'Handover code locked', 'The code was locked after too many wrong entries. Ask the finder to issue a new one.');
      out.system = { text: 'The handover code was locked after too many wrong entries.', senderId: e.finderId };
      break;
    case 'handover.completed':
      note(e.claimantId, 'handover.completed', 'Handover complete', 'Please confirm that you received your item and, if you like, rate the finder.');
      note(e.finderId, 'handover.completed', 'Handover complete', 'The code was accepted. Please confirm the handover.');
      out.system = { text: 'The handover was completed.', senderId: e.finderId };
      break;
    default:
      break; // claim.auto_failed, handover.confirmed, item.bruteforce_suspected, ...: nobody is notified (Phase 9 handles moderation)
  }
  return out;
}

module.exports = { forClaimEvent };
