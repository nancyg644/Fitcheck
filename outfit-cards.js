function outfitPhotos(items) {
  const photos = document.createElement('div');
  photos.className = 'outfit-images';
  photos.dataset.pieceCount = items.length;
  for (const { id, name, image } of items) {
    const photo = document.createElement('img');
    photo.src = image;
    photo.alt = name;
    photo.dataset.itemId = id;
    photo.loading = 'lazy';
    photos.append(photo);
  }
  return photos;
}

function createOutfitCard(outfit, { feedbackIcons = false } = {}) {
  const card = document.createElement('div');
  card.className = 'outfit-card';
  const heading = document.createElement('h3');
  heading.textContent = outfit.name;
  const description = document.createElement('p');
  description.className = 'outfit-description';
  description.textContent = outfit.description;
  const occasion = document.createElement('p');
  occasion.className = 'occasion';
  occasion.textContent = outfit.occasionLabel ??
    outfit.occasions.map((id) => occasionNames[id]).join(' · ').toUpperCase();
  const feedback = document.createElement('div');
  feedback.className = 'outfit-feedback';
  feedback.dataset.outfitId = outfit.id;
  feedback.setAttribute('role', 'group');
  feedback.setAttribute('aria-label', `Feedback for ${outfit.name}`);
  for (const [reaction, label, action] of [['up', 'Like', 'Thumbs up'], ['down', 'Dislike', 'Thumbs down']]) {
    const button = document.createElement('button');
    button.className = 'feedback-button';
    button.type = 'button';
    button.dataset.reaction = reaction;
    if (feedbackIcons) {
      const icon = document.createElement('span');
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = reaction === 'up' ? '👍' : '👎';
      button.append(icon, ` ${label}`);
    } else {
      button.textContent = label;
    }
    button.setAttribute('aria-label', `${action} for ${outfit.name}`);
    button.setAttribute('aria-pressed', 'false');
    feedback.append(button);
  }
  bindOutfitFeedback(feedback);
  card.append(outfitPhotos(outfit.items), heading, description, occasion, feedback);
  return card;
}

function renderOutfitPersonalization(card, text) {
  card.querySelector('.recommendation-label')?.remove();
  card.querySelector('.recommendation-explanation')?.remove();
  if (!text) return;
  const label = document.createElement('p');
  label.className = 'recommendation-label';
  label.textContent = 'Recommended for you';
  const explanation = document.createElement('p');
  explanation.className = 'recommendation-explanation';
  explanation.textContent = text;
  card.querySelector('h3').before(label, explanation);
}

function renderOutfitRationale(card, text) {
  if (card.querySelector('.outfit-rationale')) return;
  const rationale = document.createElement('p');
  rationale.className = 'outfit-rationale';
  rationale.textContent = text;
  card.querySelector('.outfit-description').after(rationale);
}

function renderOutfitContext(card, text) {
  card.querySelector('.context-explanation')?.remove();
  if (!text) return;
  const explanation = document.createElement('p');
  explanation.className = 'context-explanation';
  explanation.textContent = text;
  card.querySelector('h3').after(explanation);
}
