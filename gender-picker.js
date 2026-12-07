(() => {
  const picker = document.querySelector('.gender-picker');
  const status = document.getElementById('gender-status');
  const current = readGenderPreference() ?? '';
  picker.querySelector(`input[value="${current}"]`).checked = true;

  picker.addEventListener('change', ({ target }) => {
    const gender = target.value || null;
    if (!saveGenderPreference(gender)) {
      status.textContent = 'Your choice could not be saved. Check browser storage settings and try again.';
    } else if (gender) {
      status.textContent = `Outfit Ideas and Wardrobe now show ${genderOptions[gender].toLowerCase()} and unisex pieces.`;
    } else {
      status.textContent = 'Outfit Ideas and Wardrobe now show everything.';
    }
  });
})();
