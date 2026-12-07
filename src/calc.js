'use strict';

/**
 * Pure money functions. No dependencies, no side effects.
 * All amounts are in RON, rounded to 2 decimals.
 */

function round2(x) {
  const v = Math.round((Number(x) + Number.EPSILON) * 100) / 100;
  return v === 0 ? 0 : v;
}

/**
 * @param {Array<{school:0|1|boolean, present:0|1|boolean, meal_order:0|1|boolean}>} days
 * @param {number} dayRate   afterschool rate / day present
 * @param {number} mealPrice  price / portion
 * @param {{price:number, weekday:number}} [english]  English lesson: on weekday `weekday`
 *        (0 = Sunday … 3 = Wednesday), for each child present on a school day; counts toward afterschool.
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

/** @param {number} total @param {Array<{amount:number}|number>} payments */
function balance(total, payments) {
  const amount = (payments || []).reduce((acc, p) => acc + Number((p && p.amount !== undefined ? p.amount : p) || 0), 0);
  return round2(Number(total || 0) - amount);
}

function totalPaid(payments) {
  return round2((payments || []).reduce((acc, p) => acc + Number((p && p.amount !== undefined ? p.amount : p) || 0), 0));
}

/** Category of a payment: 'teacher' (afterschool) or 'meal' (catering). */
function category(payment) {
  return payment && payment.category === 'meal' ? 'meal' : 'teacher';
}

/** Amount collected per category. */
function amountsByCategory(payments) {
  const out = { teacher: 0, meal: 0 };
  for (const p of payments || []) {
    out[category(p)] = round2(out[category(p)] + Number((p && p.amount !== undefined ? p.amount : p) || 0));
  }
  return out;
}

/**
 * Balance per category: the two "pockets" are tracked separately:
 * afterschool is paid to the teacher, meals are paid to the caterer (through the collector).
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
