// triage fixture: repetition (the same check pasted once per field instead of a table or loop)
function validate(form) {
  const errors = [];
  if (form.firstName === '') {
    errors.push('first name is empty');
  } else if (form.firstName.length > 40) {
    errors.push('first name is too long');
  } else if (form.firstName.includes('<')) {
    errors.push('first name has markup');
  }
  if (form.lastName === '') {
    errors.push('last name is empty');
  } else if (form.lastName.length > 40) {
    errors.push('last name is too long');
  } else if (form.lastName.includes('<')) {
    errors.push('last name has markup');
  }
  if (form.email === '') {
    errors.push('email is empty');
  } else if (form.email.length > 40) {
    errors.push('email is too long');
  } else if (form.email.includes('<')) {
    errors.push('email has markup');
  }
  if (form.phone === '') {
    errors.push('phone is empty');
  } else if (form.phone.length > 40) {
    errors.push('phone is too long');
  } else if (form.phone.includes('<')) {
    errors.push('phone has markup');
  }
  if (form.street === '') {
    errors.push('street is empty');
  } else if (form.street.length > 40) {
    errors.push('street is too long');
  } else if (form.street.includes('<')) {
    errors.push('street has markup');
  }
  if (form.city === '') {
    errors.push('city is empty');
  } else if (form.city.length > 40) {
    errors.push('city is too long');
  } else if (form.city.includes('<')) {
    errors.push('city has markup');
  }
  if (form.region === '') {
    errors.push('region is empty');
  } else if (form.region.length > 40) {
    errors.push('region is too long');
  } else if (form.region.includes('<')) {
    errors.push('region has markup');
  }
  if (form.postal === '') {
    errors.push('postal is empty');
  } else if (form.postal.length > 40) {
    errors.push('postal is too long');
  } else if (form.postal.includes('<')) {
    errors.push('postal has markup');
  }
  if (form.country === '') {
    errors.push('country is empty');
  } else if (form.country.length > 40) {
    errors.push('country is too long');
  } else if (form.country.includes('<')) {
    errors.push('country has markup');
  }
  if (form.company === '') {
    errors.push('company is empty');
  } else if (form.company.length > 40) {
    errors.push('company is too long');
  } else if (form.company.includes('<')) {
    errors.push('company has markup');
  }
  return errors;
}

module.exports = { validate };
