// Finder/owner (and admin) view: public fields + private ones. Only built after an ownership check.
const { publicItem, publicPhotoUrl } = require('./publicItem');
const { decrypt } = require('../utils/crypto');

function ownerItem(row, ctx = {}) {
  const base = publicItem(row, { photos: [], questionCount: (ctx.questions || []).length });
  return {
    ...base,
    owner_view: true,
    private_notes: row.private_notes_enc ? decrypt(row.private_notes_enc) : null,
    exact_location: { lat: Number(row.exact_lat), lng: Number(row.exact_lng) },
    questions: (ctx.questions || []).map((q) => ({
      id: q.id,
      position: q.position,
      question: q.question,
      answer_type: q.answer_type,
      choices: q.choices_json ? (typeof q.choices_json === 'string' ? JSON.parse(q.choices_json) : q.choices_json) : null,
      expected_answer: q.expected_answer_enc ? decrypt(q.expected_answer_enc) : null,
    })),
    images: (ctx.images || []).map((img) => ({
      id: img.id,
      is_public: Boolean(img.is_public),
      url: img.path_public ? publicPhotoUrl(img) : null,
      private_url: `/api/items/${row.id}/images/${img.id}/private`,
    })),
    history: ctx.history || [],
  };
}

module.exports = { ownerItem };
