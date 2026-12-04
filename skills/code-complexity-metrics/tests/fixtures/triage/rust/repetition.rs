// triage fixture: repetition (the same check pasted once per field instead of a table or loop)
pub struct Form {
    pub first_name: String,
    pub last_name: String,
    pub email: String,
    pub phone: String,
    pub street: String,
    pub city: String,
    pub region: String,
    pub postal: String,
    pub country: String,
    pub company: String,
}

pub fn validate(form: &Form) -> Vec<String> {
    let mut errors = Vec::new();
    if form.first_name.is_empty() {
        errors.push("first name is empty".to_string());
    } else if form.first_name.len() > 40 {
        errors.push("first name is too long".to_string());
    } else if form.first_name.contains('<') {
        errors.push("first name has markup".to_string());
    }
    if form.last_name.is_empty() {
        errors.push("last name is empty".to_string());
    } else if form.last_name.len() > 40 {
        errors.push("last name is too long".to_string());
    } else if form.last_name.contains('<') {
        errors.push("last name has markup".to_string());
    }
    if form.email.is_empty() {
        errors.push("email is empty".to_string());
    } else if form.email.len() > 40 {
        errors.push("email is too long".to_string());
    } else if form.email.contains('<') {
        errors.push("email has markup".to_string());
    }
    if form.phone.is_empty() {
        errors.push("phone is empty".to_string());
    } else if form.phone.len() > 40 {
        errors.push("phone is too long".to_string());
    } else if form.phone.contains('<') {
        errors.push("phone has markup".to_string());
    }
    if form.street.is_empty() {
        errors.push("street is empty".to_string());
    } else if form.street.len() > 40 {
        errors.push("street is too long".to_string());
    } else if form.street.contains('<') {
        errors.push("street has markup".to_string());
    }
    if form.city.is_empty() {
        errors.push("city is empty".to_string());
    } else if form.city.len() > 40 {
        errors.push("city is too long".to_string());
    } else if form.city.contains('<') {
        errors.push("city has markup".to_string());
    }
    if form.region.is_empty() {
        errors.push("region is empty".to_string());
    } else if form.region.len() > 40 {
        errors.push("region is too long".to_string());
    } else if form.region.contains('<') {
        errors.push("region has markup".to_string());
    }
    if form.postal.is_empty() {
        errors.push("postal is empty".to_string());
    } else if form.postal.len() > 40 {
        errors.push("postal is too long".to_string());
    } else if form.postal.contains('<') {
        errors.push("postal has markup".to_string());
    }
    if form.country.is_empty() {
        errors.push("country is empty".to_string());
    } else if form.country.len() > 40 {
        errors.push("country is too long".to_string());
    } else if form.country.contains('<') {
        errors.push("country has markup".to_string());
    }
    if form.company.is_empty() {
        errors.push("company is empty".to_string());
    } else if form.company.len() > 40 {
        errors.push("company is too long".to_string());
    } else if form.company.contains('<') {
        errors.push("company has markup".to_string());
    }
    errors
}
