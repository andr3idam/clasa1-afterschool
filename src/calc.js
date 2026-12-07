'use strict';

/**
 * Funcții pure de bani. Nicio dependință, niciun side effect.
 * Toate sumele sunt în RON, rotunjite la 2 zecimale.
 */

function round2(x) {
  const v = Math.round((Number(x) + Number.EPSILON) * 100) / 100;
  return v === 0 ? 0 : v;
}

/**
 * @param {Array<{scoala:0|1|boolean, prezent:0|1|boolean, comanda:0|1|boolean}>} zile
 * @param {number} tarifZi   tarif afterschool / zi prezentă
 * @param {number} pretMasa  preț / porție
 * @param {{pret:number, ziSaptamana:number}} [engleza]  lecția de engleză: în ziua `ziSaptamana`
 *        (0 = duminică … 3 = miercuri), pentru fiecare copil prezent într-o zi cu program; intră la afterschool.
 */
function calculateInvoice(days, dayRate, mealPrice, english) {
  const dayRateNum = Number(dayRate) || 0;
  const mealPriceNum = Number(mealPrice) || 0;
  const englishPriceNum = english ? Number(english.price) || 0 : 0;
  const englishDayNum = english ? Number(english.weekday) : -1;
  let daysPresent = 0;
  let portions = 0;
  let absencesWithMeal = 0;
  let englishLessons = 0;

  for (const z of days || []) {
    if (!z) continue;
    const school = z.school === 1 || z.school === true;
    if (!school) continue;
    const present = !(z.present === 0 || z.present === false);
    const meal_order = z.meal_order === 1 || z.meal_order === true;
    if (!present) {
      if (meal_order) absencesWithMeal++;
      continue;
    }
    daysPresent++;
    if (meal_order) portions++;
    if (englishPriceNum && z.date && new Date(z.date + 'T12:00:00Z').getUTCDay() === englishDayNum) englishLessons++;
  }

  const totalEnglish = round2(englishLessons * englishPriceNum);
  const totalAfterschool = round2(daysPresent * dayRateNum + totalEnglish);
  const totalFood = round2(portions * mealPriceNum);
  return {
    daysPresent,
    portions,
    absencesWithMeal,
    englishLessons,
    totalEnglish,
    totalAfterschool,
    totalFood,
    total: round2(totalAfterschool + totalFood),
  };
}

/** @param {number} total @param {Array<{suma:number}|number>} plati */
function balance(total, payments) {
  const amount = (payments || []).reduce((acc, p) => acc + Number((p && p.amount !== undefined ? p.amount : p) || 0), 0);
  return round2(Number(total || 0) - amount);
}

function totalPaid(payments) {
  return round2((payments || []).reduce((acc, p) => acc + Number((p && p.amount !== undefined ? p.amount : p) || 0), 0));
}

/** Categoria unei plăți: 'invatatoare' (afterschool) sau 'masa' (catering). */
function category(payment) {
  return payment && payment.category === 'meal' ? 'meal' : 'teacher';
}

/** Suma încasată pe fiecare categorie. */
function amountsByCategory(payments) {
  const out = { teacher: 0, meal: 0 };
  for (const p of payments || []) {
    out[category(p)] = round2(out[category(p)] + Number((p && p.amount !== undefined ? p.amount : p) || 0));
  }
  return out;
}

/**
 * Restul pe fiecare categorie — cele două „buzunare" se urmăresc separat:
 * afterschool-ul se dă învățătoarei, masa se plătește cateringului (prin colector).
 */
function balances(totalAfterschool, totalFood, payments) {
  const s = amountsByCategory(payments);
  return {
    teacherPaid: s.teacher,
    mealPaid: s.meal,
    teacherBalance: round2(Number(totalAfterschool || 0) - s.teacher),
    mealBalance: round2(Number(totalFood || 0) - s.meal),
  };
}

module.exports = { calculateInvoice, balance, totalPaid, round2, category, amountsByCategory, balances };
