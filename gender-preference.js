const genderPreferenceKey = 'fitcheck:gender';

const genderOptions = { male: 'Male', female: 'Female' };

// Each choice hides pieces from the other department. Unisex pieces always stay.
const genderHiddenDepartment = { male: 'womens', female: 'mens' };

function readGenderPreference(storage) {
  try {
    const value = (storage ?? localStorage).getItem(genderPreferenceKey);
    return Object.hasOwn(genderOptions, value) ? value : null;
  } catch {
    return null;
  }
}

function saveGenderPreference(value, storage) {
  try {
    const store = storage ?? localStorage;
    if (Object.hasOwn(genderOptions, value)) {
      store.setItem(genderPreferenceKey, value);
    } else {
      store.removeItem(genderPreferenceKey);
    }
    return true;
  } catch {
    return false;
  }
}

function fitsGender(items, gender) {
  const hidden = genderHiddenDepartment[gender];
  return !hidden || !items.some((item) => item?.department === hidden);
}

if (typeof module !== 'undefined') {
  module.exports = { genderOptions, readGenderPreference, saveGenderPreference, fitsGender };
}
