// Suggested verification questions per category. They are open questions only the owner could answer
// (no yes/no, no answer visible in a photo). The finder edits the wording and fills in the answers.
const GENERIC = [
  { question: 'What is written or engraved on it?', answer_type: 'exact' },
  { question: 'What small mark, scratch or damage does it have?', answer_type: 'free_text' },
  { question: 'What was inside or attached to it?', answer_type: 'free_text' },
];

export const TEMPLATES = {
  Phones: [
    { question: 'What is the lock-screen wallpaper?', answer_type: 'free_text' },
    { question: 'What colour is the phone case?', answer_type: 'choice' },
    { question: 'What are the last 4 characters of the IMEI?', answer_type: 'exact' },
  ],
  Wallets: [
    { question: 'How many cards are inside, and which banks?', answer_type: 'free_text' },
    { question: 'How much cash is inside?', answer_type: 'exact' },
    { question: 'What is stored in the coin pocket?', answer_type: 'free_text' },
  ],
  Keys: [
    { question: 'What keychain or charm is attached?', answer_type: 'free_text' },
    { question: 'How many keys are on the ring?', answer_type: 'exact' },
    { question: 'What brand is stamped on the largest key?', answer_type: 'exact' },
  ],
  Bags: [
    { question: 'What is in the front pocket?', answer_type: 'free_text' },
    { question: 'What brand label is inside the bag?', answer_type: 'exact' },
    { question: 'What colour is the zipper pull?', answer_type: 'choice' },
  ],
  Documents: [
    { question: 'What is the full name on the document?', answer_type: 'exact' },
    { question: 'What is the date of birth on it?', answer_type: 'exact' },
    { question: 'What is the last 4 digits of the document number?', answer_type: 'exact' },
  ],
  Electronics: [
    { question: 'What sticker or label is on it?', answer_type: 'free_text' },
    { question: 'What are the last 4 characters of the serial number?', answer_type: 'exact' },
    { question: 'What is saved as the first contact or file?', answer_type: 'free_text' },
  ],
  Pets: [
    { question: 'What is written on the collar tag?', answer_type: 'exact' },
    { question: 'What unusual marking does the pet have?', answer_type: 'free_text' },
    { question: 'What is the pet called by its owner?', answer_type: 'exact' },
  ],
  Jewelry: [
    { question: 'What is engraved on it?', answer_type: 'exact' },
    { question: 'What stone or detail is on it?', answer_type: 'free_text' },
    { question: 'What was the occasion it was given for?', answer_type: 'free_text' },
  ],
  Clothing: [
    { question: 'What brand label or size is inside?', answer_type: 'exact' },
    { question: 'What was left in the pockets?', answer_type: 'free_text' },
    { question: 'What stain, tear or repair does it have?', answer_type: 'free_text' },
  ],
};

export const templatesFor = (categoryName) => TEMPLATES[categoryName] || GENERIC;
