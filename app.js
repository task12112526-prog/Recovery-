import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  })
  : null;

(() => {
  "use strict";

  const STORAGE_KEY = "recovery-manager-v1";
  const CASE_STORAGE_KEY = "recovery-cases-v1";
  const TAAWAN_STORAGE_KEY = "recovery-taawan-v1";
  const $ = (selector) => document.querySelector(selector);
  const loanForm = $("#loan-form");
  const caseForm = $("#case-form");
  const taawanForm = $("#taawan-form");
  const paymentDialog = $("#payment-dialog");
  const paymentForm = $("#payment-form");
  let loans = loadLoans();
  let cases = loadCases();
  let taawanRecords = loadTaawanRecords();
  let toastTimer;
  let session = null;
  let activeView = "loans-view";
  const caseStatuses = {
    new: "نیا",
    review: "جائزہ جاری",
    reported: "ادارے کو رپورٹ",
    closed: "بند",
  };
  const caseCategories = {
    online: "آن لائن فراڈ",
    payment: "ادائیگی / ٹرانزیکشن",
    identity: "شناخت کا غلط استعمال",
    other: "دیگر",
  };
  const personFieldLimits = {
    fatherName: 100,
    address: 500,
    country: 100,
    province: 100,
    division: 100,
    district: 100,
    town: 100,
    tehsil: 100,
    unionCouncil: 100,
  };
  let locationDataPromise;
  let locationCountries = [];
  let locationStates;
  let countryByName = new Map();
  let pakistanLocations;
  let pakistanProvinceByName = new Map();
  let pakistanDivisionByName = new Map();
  const pakistanProvinceUrduNames = {
    ajk: "آزاد کشمیر",
    bl: "بلوچستان",
    gb: "گلگت بلتستان",
    ict: "اسلام آباد",
    kp: "خیبر پختونخوا",
    pb: "پنجاب",
    sd: "سندھ",
  };
  const pakistanProvinceAliases = {
    ajk: ["ajk", "azad kashmir", "azad jammu and kashmir"],
    bl: ["balochistan"],
    gb: ["gb", "gilgit baltistan"],
    ict: ["ict", "islamabad"],
    kp: ["kpk", "nwfp"],
  };
  const locationKey = (value) => String(value ?? "").trim().toLocaleLowerCase();

  function initializeLocationSearch(formId, countryListId, provinceListId, divisionListId, districtListId) {
    const form = $(`#${formId}`);
    const countryInput = form.elements.country;
    const provinceInput = form.elements.province;
    const divisionInput = form.elements.division;
    const districtInput = form.elements.district;
    const countryList = $(`#${countryListId}`);
    const provinceList = $(`#${provinceListId}`);
    const divisionList = $(`#${divisionListId}`);
    const districtList = $(`#${districtListId}`);
    let lastCountryValue = countryInput.value;
    let lastProvinceValue = provinceInput.value;
    let lastDivisionValue = divisionInput.value;
    const countryCode = () => countryByName.get(locationKey(countryInput.value));
    const provinceRecord = () => pakistanProvinceByName.get(locationKey(provinceInput.value));
    const divisionRecord = () => pakistanDivisionByName.get(locationKey(divisionInput.value));

    const updateProvinces = () => {
      if (!locationStates) return;
      const code = countryCode();
      if (code === "PK" && pakistanLocations) {
        provinceList.innerHTML = pakistanLocations.provinces.map((province) => {
          const urdu = pakistanProvinceUrduNames[province.id] ?? province.name;
          return `<option value="${escapeHtml(province.name)}" label="${escapeHtml(urdu)}"></option>
            ${urdu === province.name ? "" : `<option value="${escapeHtml(urdu)}" label="${escapeHtml(province.name)}"></option>`}`;
        }).join("");
        return;
      }
      const states = code ? locationStates.getStatesOfCountry(code) : [];
      provinceList.innerHTML = states.map((state) => {
        return `<option value="${escapeHtml(state.name)}"></option>`;
      }).join("");
    };
    const updateDivisions = () => {
      divisionList.innerHTML = "";
      districtList.innerHTML = "";
      if (countryCode() !== "PK" || !pakistanLocations) return;
      const province = provinceRecord();
      if (!province) return;
      const divisions = pakistanLocations.divisions.filter((item) => item.provinceId === province.id);
      divisionList.innerHTML = divisions.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
      if (divisions.length === 0) {
        const districts = pakistanLocations.districts.filter((item) => item.provinceId === province.id);
        districtList.innerHTML = districts.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
      }
    };
    const updateDistricts = () => {
      districtList.innerHTML = "";
      if (countryCode() !== "PK" || !pakistanLocations) return;
      const province = provinceRecord();
      if (!province) return;
      const divisions = pakistanLocations.divisions.filter((item) => item.provinceId === province.id);
      if (divisions.length === 0) {
        const districts = pakistanLocations.districts.filter((item) => item.provinceId === province.id);
        districtList.innerHTML = districts.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
        return;
      }
      const division = divisionRecord();
      if (!division || division.provinceId !== province.id) return;
      const districts = pakistanLocations.districts.filter((item) => item.divisionId === division.id);
      districtList.innerHTML = districts.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
    };
    const loadCountries = async () => {
      if (!locationDataPromise) {
        locationDataPromise = Promise.all([
          import("country-state-city"),
          import("pakistan-address/data.json"),
        ]).then(([{ Country, State }, { default: data }]) => {
          const names = new Intl.DisplayNames(["ur-PK"], { type: "region" });
          locationCountries = Country.getAllCountries().map((country) => ({
            code: country.isoCode,
            english: country.name,
            urdu: names.of(country.isoCode) || country.name,
          }));
          countryByName = new Map(locationCountries.flatMap((country) => [
            [country.english.toLocaleLowerCase(), country.code],
            [country.urdu.toLocaleLowerCase(), country.code],
          ]));
          locationStates = State;
          pakistanLocations = data;
          pakistanProvinceByName = new Map();
          pakistanDivisionByName = new Map();
          for (const province of data.provinces) {
            pakistanProvinceByName.set(locationKey(province.name), province);
            pakistanProvinceByName.set(locationKey(pakistanProvinceUrduNames[province.id]), province);
            for (const alias of pakistanProvinceAliases[province.id] ?? []) {
              pakistanProvinceByName.set(locationKey(alias), province);
            }
          }
          for (const division of data.divisions) {
            pakistanDivisionByName.set(locationKey(division.name), division);
          }
        });
      }
      await locationDataPromise;
      if (countryList.dataset.loaded) {
        updateProvinces();
        updateDivisions();
        updateDistricts();
        return;
      }
      countryList.innerHTML = locationCountries.map((country) => `
        <option value="${escapeHtml(country.english)}" label="${escapeHtml(country.urdu)}"></option>
        ${country.urdu === country.english ? "" : `<option value="${escapeHtml(country.urdu)}" label="${escapeHtml(country.english)}"></option>`}`
      ).join("");
      countryList.dataset.loaded = "true";
      updateProvinces();
      updateDivisions();
      updateDistricts();
    };
    const handleFocus = () => loadCountries().catch((error) => {
      console.error("Could not load country and province options", error);
      showToast("ملک اور صوبوں کی فہرست لوڈ نہیں ہو سکی۔");
    });
    countryInput.addEventListener("focus", handleFocus);
    provinceInput.addEventListener("focus", handleFocus);
    divisionInput.addEventListener("focus", handleFocus);
    districtInput.addEventListener("focus", handleFocus);
    countryInput.addEventListener("input", updateProvinces);
    countryInput.addEventListener("input", updateDivisions);
    countryInput.addEventListener("change", () => {
      if (countryInput.value !== lastCountryValue) {
        provinceInput.value = "";
        divisionInput.value = "";
        districtInput.value = "";
      }
      lastCountryValue = countryInput.value;
      updateProvinces();
      updateDivisions();
      updateDistricts();
    });
    provinceInput.addEventListener("input", updateDivisions);
    provinceInput.addEventListener("change", () => {
      if (provinceInput.value !== lastProvinceValue) {
        divisionInput.value = "";
        districtInput.value = "";
      }
      lastProvinceValue = provinceInput.value;
      updateDivisions();
    });
    divisionInput.addEventListener("input", updateDistricts);
    divisionInput.addEventListener("change", () => {
      if (divisionInput.value !== lastDivisionValue) districtInput.value = "";
      lastDivisionValue = divisionInput.value;
      updateDistricts();
    });
    form.addEventListener("reset", () => queueMicrotask(() => {
      lastCountryValue = countryInput.value;
      lastProvinceValue = provinceInput.value;
      lastDivisionValue = divisionInput.value;
      updateProvinces();
      updateDivisions();
      updateDistricts();
    }));
    updateProvinces();
  }

  function loadLoans() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error("Stored data is not a list");
      return parsed.filter((loan) => loan && typeof loan.id === "string"
        && typeof loan.name === "string" && Number.isFinite(loan.totalDue)
        && Array.isArray(loan.payments));
    } catch (error) {
      console.error("Could not read saved recovery records", error);
      showToast("محفوظ ریکارڈ نہیں پڑھے جا سکے۔ بیک اپ فائل چیک کریں۔");
      return [];
    }
  }

  function saveLoans() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(loans));
      return true;
    } catch (error) {
      console.error("Could not save recovery records", error);
      showToast("ریکارڈ محفوظ نہیں ہو سکا۔ ڈیوائس کی جگہ چیک کریں۔");
      return false;
    }
  }

  function loadCases() {
    try {
      const saved = localStorage.getItem(CASE_STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error("Stored case data is not a list");
      return parsed.filter((item) => item && typeof item.id === "string"
        && typeof item.title === "string" && typeof item.complainant === "string"
        && Number.isFinite(item.claimedAmount) && typeof item.status === "string");
    } catch (error) {
      console.error("Could not read saved case records", error);
      showToast("فراڈ کیسز کا محفوظ ڈیٹا نہیں پڑھا جا سکا۔");
      return [];
    }
  }

  function saveCases() {
    try {
      localStorage.setItem(CASE_STORAGE_KEY, JSON.stringify(cases));
      return true;
    } catch (error) {
      console.error("Could not save case records", error);
      showToast("فراڈ کیس محفوظ نہیں ہو سکا۔ ڈیوائس کی جگہ چیک کریں۔");
      return false;
    }
  }

  function loadTaawanRecords() {
    try {
      const saved = localStorage.getItem(TAAWAN_STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error("Stored taawan data is not a list");
      return parsed.filter((record) => record && typeof record.id === "string"
        && typeof record.personName === "string" && Number.isFinite(record.totalAmount)
        && Array.isArray(record.payments));
    } catch (error) {
      console.error("Could not read saved taawan records", error);
      showToast("تاوان کا محفوظ ڈیٹا نہیں پڑھا جا سکا۔");
      return [];
    }
  }

  function saveTaawanRecords() {
    try {
      localStorage.setItem(TAAWAN_STORAGE_KEY, JSON.stringify(taawanRecords));
      return true;
    } catch (error) {
      console.error("Could not save taawan records", error);
      showToast("تاوان کا ریکارڈ محفوظ نہیں ہو سکا۔ ڈیوائس کی جگہ چیک کریں۔");
      return false;
    }
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  function amount(value) {
    return new Intl.NumberFormat("ur-PK", {
      style: "currency", currency: "PKR", maximumFractionDigits: 2,
    }).format(value);
  }

  function normalizeNic(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    if (!/^[0-9-]+$/.test(raw)) return null;
    const digits = raw.replace(/-/g, "");
    return /^[0-9]{13}$/.test(digits) ? digits : null;
  }

  function formatNic(value) {
    const digits = String(value ?? "").replace(/-/g, "");
    return /^[0-9]{13}$/.test(digits)
      ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`
      : "درج نہیں";
  }

  function readPersonFields(data) {
    const fields = {};
    for (const [name, maxLength] of Object.entries(personFieldLimits)) {
      const value = String(data.get(name) ?? "").trim();
      if (value.length > maxLength) return null;
      fields[name] = value;
    }
    return fields;
  }

  function normalizePersonFields(record) {
    const fields = {};
    for (const [name, maxLength] of Object.entries(personFieldLimits)) {
      const value = record[name] ?? "";
      if (typeof value !== "string" || value.length > maxLength) return null;
      fields[name] = value.trim();
    }
    return fields;
  }

  function addCasePersonRow(person = {}) {
    const row = document.createElement("div");
    row.className = "case-person-row";
    row.innerHTML = `
      <label>شامل فرد کا نام<input name="relatedPersonName" maxlength="100" required value="${escapeHtml(person.name ?? "")}" /></label>
      <label>CNIC (13 ہندسے)<input name="relatedPersonNic" type="text" inputmode="numeric" autocomplete="off" maxlength="15" required value="${escapeHtml(formatNic(person.nic) === "درج نہیں" ? "" : formatNic(person.nic))}" placeholder="xxxxx-xxxxxxx-x" /></label>
      <button class="small-button case-person-remove" type="button">ہٹائیں</button>`;
    $("#case-people-list").append(row);
  }

  function readCasePeople() {
    const people = [];
    for (const row of $("#case-people-list").querySelectorAll(".case-person-row")) {
      const name = row.querySelector('input[name="relatedPersonName"]').value.trim();
      const nic = normalizeNic(row.querySelector('input[name="relatedPersonNic"]').value);
      if (!name && !nic) continue;
      if (!name) return { people: [], error: "شامل فرد کا نام درج کریں۔" };
      if (!nic) return { people: [], error: "ہر شامل فرد کا درست 13 ہندسوں والا CNIC درج کریں۔" };
      people.push({ name, nic });
    }
    if (people.length > 25) return { people: [], error: "ایک کیس میں زیادہ سے زیادہ 25 شامل افراد درج کیے جا سکتے ہیں۔" };
    return { people, error: "" };
  }

  function normalizeCaseDetails(record) {
    const legalGuidance = record.legalGuidance ?? "";
    const shariahGuidance = record.shariahGuidance ?? "";
    const decidingMufti = record.decidingMufti ?? "";
    const sourcePeople = record.relatedPeople ?? [];
    if (typeof legalGuidance !== "string" || legalGuidance.length > 2000
      || typeof shariahGuidance !== "string" || shariahGuidance.length > 2000
      || typeof decidingMufti !== "string" || decidingMufti.length > 120
      || !Array.isArray(sourcePeople) || sourcePeople.length > 25) return null;
    const relatedPeople = [];
    for (const person of sourcePeople) {
      if (!person || typeof person.name !== "string" || person.name.trim().length < 1
        || person.name.length > 100) return null;
      const nic = normalizeNic(person.nic);
      if (!nic) return null;
      relatedPeople.push({ name: person.name.trim(), nic });
    }
    return {
      legalGuidance: legalGuidance.trim(),
      shariahGuidance: shariahGuidance.trim(),
      decidingMufti: decidingMufti.trim(),
      relatedPeople,
    };
  }

  function collected(loan) {
    return loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
  }

  function remaining(loan) {
    return Math.max(0, loan.totalDue - collected(loan));
  }

  function taawanCollected(record) {
    return record.payments.reduce((sum, payment) => sum + payment.amount, 0);
  }

  function taawanRemaining(record) {
    return Math.max(0, record.totalAmount - taawanCollected(record));
  }

  function nextTaawanDueDate(record) {
    if (!record.dueDate) return null;
    const next = new Date(`${record.dueDate}T00:00:00Z`);
    if (record.frequency === "weekly") next.setUTCDate(next.getUTCDate() + 7);
    else if (record.frequency === "biweekly") next.setUTCDate(next.getUTCDate() + 14);
    else {
      const day = next.getUTCDate();
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + 1);
      const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      next.setUTCDate(Math.min(day, lastDay));
    }
    return next.toISOString().slice(0, 10);
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("ur-PK").format(date);
  }

  function formatPKDateTimeInput(value) {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date).replace(" ", "T");
  }

  function setupChannelPreferenceForm(form) {
    const consent = form.querySelector('input[name="contactConsent"]');
    const channels = form.querySelectorAll('input[name="channels"]');
    const update = () => channels.forEach((input) => { input.disabled = !consent.checked; });
    consent.addEventListener("change", update);
    update();
  }

  function isCloudSession() {
    return Boolean(supabase && session);
  }

  function setActiveView(viewId) {
    activeView = viewId;
    $("#top-search-input").placeholder = viewId === "loans-view"
      ? "نام، فون، NIC یا پتہ تلاش کریں"
      : viewId === "cases-view"
        ? "کیس، نام، فون یا NIC تلاش کریں"
        : "تاوان، نام، CNIC یا کیس تلاش کریں";
    document.querySelectorAll(".section-tab").forEach((tab) => {
      const selected = tab.dataset.view === activeView;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
    document.querySelectorAll(".app-view").forEach((view) => {
      view.hidden = view.id !== activeView;
    });
  }

  function updateAppAccess() {
    const authPanel = $("#auth-panel");
    const nav = $(".section-nav");
    const email = $("#auth-email");
    const signOut = $("#signout-button");
    const exportButton = $("#export-button");
    const restoreButton = $("#restore-button");
    if (!supabase) {
      authPanel.hidden = true;
      nav.hidden = false;
      $("#record-tools").hidden = false;
      $("#top-search-wrap").hidden = false;
      $("#demo-data-button").hidden = false;
      email.hidden = true;
      signOut.hidden = true;
      exportButton.hidden = false;
      restoreButton.hidden = false;
      $(".notice").hidden = false;
      $("#integration-banner").hidden = false;
      $("#integration-banner").textContent = "Local mode: data stays in this browser. Automatic SMS, email, and WhatsApp reminders are off until a separate Recovery Supabase project and provider credentials are configured.";
      $("#privacy-notice-text").textContent = "Local mode میں NIC، پتہ اور ذاتی معلومات browser storage میں encrypted نہیں ہوتے؛ حقیقی شناختی معلومات صرف محفوظ cloud mode میں درج کریں۔ بیک اپ میں یہ معلومات شامل ہوں گی، اسے محفوظ رکھیں۔";
      setActiveView(activeView);
      return;
    }

    const signedIn = Boolean(session);
    authPanel.hidden = signedIn;
    nav.hidden = !signedIn;
    $("#record-tools").hidden = !signedIn;
    $("#top-search-wrap").hidden = !signedIn;
    $("#demo-data-button").hidden = true;
    email.hidden = !signedIn;
    signOut.hidden = !signedIn;
    exportButton.hidden = !signedIn;
    restoreButton.hidden = !signedIn;
    $(".notice").hidden = !signedIn;
    $("#integration-banner").hidden = !signedIn;
    if (signedIn) {
      email.textContent = session.user.email ?? "";
      $("#integration-banner").textContent = "Recovery cloud connected. Reminders use Pakistan time and are sent only to opted-in contacts; private case details are never included.";
      $("#privacy-notice-text").textContent = "Cloud records الگ Recovery Supabase project میں محفوظ اور ہر account کے لیے RLS سے محدود ہیں۔ NIC اور پتہ notification providers کو نہیں بھیجے جاتے؛ export backup میں شامل ہوں گے، اسے محفوظ رکھیں۔";
      setActiveView(activeView);
    } else {
      document.querySelectorAll(".app-view").forEach((view) => { view.hidden = true; });
    }
  }

  async function loadCloudRecords() {
    if (!isCloudSession()) return;
    const { data: loanRows, error: loanError } = await supabase.from("recovery_loans")
      .select("*,recovery_loan_payments(*)")
      .order("created_at", { ascending: false });
    if (loanError) throw loanError;
    const { data: caseRows, error: caseError } = await supabase.from("recovery_fraud_cases")
      .select("*")
      .order("created_at", { ascending: false });
    if (caseError) throw caseError;
    const { data: taawanRows, error: taawanError } = await supabase.from("recovery_taawan")
      .select("*,recovery_taawan_payments(*)")
      .order("created_at", { ascending: false });
    if (taawanError) throw taawanError;
    const { data: caseHistoryRows, error: caseHistoryError } = await supabase.from("recovery_case_history")
      .select("case_id,action,details,created_at")
      .order("created_at", { ascending: false });
    if (caseHistoryError) throw caseHistoryError;
    const caseHistoryById = new Map();
    for (const entry of caseHistoryRows ?? []) {
      if (!caseHistoryById.has(entry.case_id)) caseHistoryById.set(entry.case_id, []);
      caseHistoryById.get(entry.case_id).push({
        action: entry.action,
        details: entry.details,
        created_at: entry.created_at,
      });
    }
    loans = (loanRows ?? []).map((row) => ({
      id: row.id,
      name: row.borrower_name,
      nic: row.borrower_nic ?? "",
      fatherName: row.borrower_father_name ?? "",
      address: row.borrower_address ?? "",
      country: row.borrower_country ?? "",
      province: row.borrower_province ?? "",
      division: row.borrower_division ?? "",
      district: row.borrower_district ?? "",
      town: row.borrower_town ?? "",
      tehsil: row.borrower_tehsil ?? "",
      unionCouncil: row.borrower_union_council ?? "",
      phone: row.borrower_phone,
      email: row.borrower_email,
      principal: Number(row.principal),
      totalDue: Number(row.total_due),
      installment: Number(row.installment_amount),
      dueDate: row.due_date,
      frequency: row.installment_frequency,
      note: row.note,
      contactConsent: Boolean(row.contact_consent_at),
      channels: row.notification_channels ?? [],
      createdAt: row.created_at,
      payments: (row.recovery_loan_payments ?? []).map((payment) => ({
        id: payment.id,
        amount: Number(payment.amount),
        date: payment.paid_at,
        note: payment.note,
        createdAt: payment.created_at,
      })),
    }));
    cases = (caseRows ?? []).map((row) => ({
      id: row.id,
      caseNumber: row.case_number,
      title: row.title,
      complainant: row.complainant_name,
      nic: row.complainant_nic ?? "",
      fatherName: row.complainant_father_name ?? "",
      address: row.complainant_address ?? "",
      country: row.complainant_country ?? "",
      province: row.complainant_province ?? "",
      division: row.complainant_division ?? "",
      district: row.complainant_district ?? "",
      town: row.complainant_town ?? "",
      tehsil: row.complainant_tehsil ?? "",
      unionCouncil: row.complainant_union_council ?? "",
      subject: row.related_party,
      relatedPeople: row.related_people ?? [],
      category: row.category,
      claimedAmount: Number(row.claimed_amount),
      incidentDate: row.incident_date,
      status: row.status,
      reference: row.reference,
      description: row.description,
      legalGuidance: row.legal_guidance ?? "",
      shariahGuidance: row.shariah_guidance ?? "",
      decidingMufti: row.deciding_mufti_name ?? "",
      phone: row.complainant_phone,
      email: row.complainant_email,
      followUpAt: row.follow_up_at,
      contactConsent: Boolean(row.contact_consent_at),
      channels: row.notification_channels ?? [],
      createdAt: row.created_at,
      history: caseHistoryById.get(row.id) ?? [],
    }));
    taawanRecords = (taawanRows ?? []).map((row) => ({
      id: row.id,
      personName: row.person_name,
      nic: row.person_nic ?? "",
      title: row.agreement_title,
      caseId: row.case_id,
      collectionMode: row.collection_mode,
      totalAmount: Number(row.total_amount),
      installmentAmount: Number(row.installment_amount),
      dueDate: row.due_date,
      frequency: row.installment_frequency,
      note: row.note,
      phone: row.person_phone,
      email: row.person_email,
      contactConsent: Boolean(row.contact_consent_at),
      channels: row.notification_channels ?? [],
      createdAt: row.created_at,
      payments: (row.recovery_taawan_payments ?? []).map((payment) => ({
        id: payment.id,
        amount: Number(payment.amount),
        date: payment.paid_at,
        note: payment.note,
        createdAt: payment.created_at,
      })),
    }));
    render();
  }

  async function refreshCloudRecords() {
    try {
      await loadCloudRecords();
      return true;
    } catch (error) {
      console.error("Could not refresh Recovery records", error);
      showToast("Cloud ریکارڈ اپ ڈیٹ نہیں ہو سکے۔");
      return false;
    }
  }

  function selectedChannels(form) {
    return new FormData(form).getAll("channels").map(String);
  }

  function providerPhone(value) {
    const cleaned = value.trim().replace(/[()\s-]/g, "");
    if (/^03\d{9}$/.test(cleaned)) return `+92${cleaned.slice(1)}`;
    if (/^92\d{10}$/.test(cleaned)) return `+${cleaned}`;
    return cleaned;
  }

  function validateNotificationContacts({ consent, channels, phone, email }) {
    if (!consent || channels.length === 0) return true;
    if (channels.some((channel) => channel === "sms" || channel === "whatsapp")
      && !/^\+[1-9]\d{7,14}$/.test(providerPhone(phone))) {
      showToast("SMS/WhatsApp reminders کے لیے درست international فون نمبر درج کریں۔");
      return false;
    }
    if (channels.includes("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      showToast("Email reminder منتخب ہے؛ درست email درج کریں۔");
      return false;
    }
    return true;
  }

  function dateOffset(days) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function timestampOffset(days) {
    return new Date(Date.now() - days * 86_400_000).toISOString();
  }

  function createDemoLoans() {
    const examples = [
      { principal: 50000, totalDue: 55000, installment: 5000, frequency: "monthly", payments: [10000] },
      { principal: 30000, totalDue: 30000, installment: 5000, frequency: "weekly", payments: [15000, 15000] },
      { principal: 100000, totalDue: 120000, installment: 10000, frequency: "monthly", payments: [20000] },
      { principal: 25000, totalDue: 25000, installment: 5000, frequency: "biweekly", payments: [5000] },
      { principal: 80000, totalDue: 90000, installment: 9000, frequency: "monthly", payments: [18000, 9000] },
    ];
    return examples.map((example, index) => {
      const number = index + 1;
      return {
        id: crypto.randomUUID(),
        demoRecord: true,
        name: `ڈیمو قرض دار ${number}`,
        nic: "",
        fatherName: `نمونہ والد ${number}`,
        address: `نمونہ پتہ ${number}، ڈیمو محلہ`,
        country: "پاکستان",
        province: "نمونہ صوبہ",
        division: `نمونہ ڈویژن ${number}`,
        district: `نمونہ ضلع ${number}`,
        town: `نمونہ ٹاؤن ${number}`,
        tehsil: `نمونہ تحصیل ${number}`,
        unionCouncil: `نمونہ UC ${number}`,
        phone: "",
        email: "",
        principal: example.principal,
        totalDue: example.totalDue,
        installment: example.installment,
        dueDate: example.payments.reduce((sum, payment) => sum + payment, 0) >= example.totalDue
          ? null
          : dateOffset(number * 5),
        frequency: example.frequency,
        note: "ڈیمو ڈیٹا؛ حقیقی ریکارڈ نہیں۔",
        contactConsent: false,
        channels: [],
        createdAt: timestampOffset(number),
        payments: example.payments.map((payment, paymentIndex) => ({
          id: crypto.randomUUID(),
          amount: payment,
          date: dateOffset(-number - paymentIndex),
          note: "ڈیمو وصولی",
          createdAt: timestampOffset(number + paymentIndex),
        })),
      };
    });
  }

  function createDemoCases() {
    const examples = [
      { status: "new", category: "online", claimedAmount: 12000 },
      { status: "review", category: "payment", claimedAmount: 8500 },
      { status: "reported", category: "identity", claimedAmount: 0 },
      { status: "closed", category: "other", claimedAmount: 25000 },
      { status: "review", category: "online", claimedAmount: 4300 },
    ];
    return examples.map((example, index) => {
      const number = index + 1;
      const createdAt = timestampOffset(number + 2);
      return {
        id: crypto.randomUUID(),
        demoRecord: true,
        caseNumber: `DEMO-CASE-${String(number).padStart(2, "0")}`,
        title: `ڈیمو کیس ${number}`,
        complainant: `ڈیمو درخواست گزار ${number}`,
        nic: "",
        fatherName: `نمونہ والد ${number}`,
        address: `نمونہ پتہ ${number}، ڈیمو محلہ`,
        country: "پاکستان",
        province: "نمونہ صوبہ",
        division: `نمونہ ڈویژن ${number}`,
        district: `نمونہ ضلع ${number}`,
        town: `نمونہ ٹاؤن ${number}`,
        tehsil: `نمونہ تحصیل ${number}`,
        unionCouncil: `نمونہ UC ${number}`,
        subject: "نمونہ ادارہ",
        category: example.category,
        claimedAmount: example.claimedAmount,
        incidentDate: dateOffset(-number * 2),
        status: example.status,
        reference: `DEMO-REF-${String(number).padStart(2, "0")}`,
        description: "یہ فرضی ڈیمو تفصیل ہے، کسی حقیقی شخص یا واقعے سے تعلق نہیں۔",
        phone: "",
        email: "",
        followUpAt: dateOffset(number + 3) + "T10:00:00.000Z",
        contactConsent: false,
        channels: [],
        createdAt,
        history: [
          { action: "created", at: createdAt },
          ...(example.status === "new" ? [] : [{
            action: "status_changed",
            from: "new",
            to: example.status,
            at: timestampOffset(number),
          }]),
        ],
      };
    });
  }

  function updateDemoDataButton() {
    const hasDemoData = loans.some((loan) => loan.demoRecord)
      || cases.some((item) => item.demoRecord);
    $("#demo-data-button").textContent = hasDemoData
      ? "ڈیمو ڈیٹا ہٹائیں"
      : "5 قرض + 5 کیس ڈیمو شامل کریں";
  }

  function render() {
    const totalLoan = loans.reduce((sum, loan) => sum + loan.totalDue, 0);
    const totalCollected = loans.reduce((sum, loan) => sum + collected(loan), 0);
    $("#summary-loans").textContent = amount(totalLoan);
    $("#summary-collected").textContent = amount(totalCollected);
    $("#summary-outstanding").textContent = amount(Math.max(0, totalLoan - totalCollected));
    $("#summary-count").textContent = `${loans.length} افراد`;
    $("#summary-active").textContent = loans.filter((loan) => remaining(loan) > 0).length;

    const search = $("#top-search-input").value.trim().toLocaleLowerCase();
    const status = $("#status-filter").value;
    const visible = loans.filter((loan) => {
      const matchesSearch = `${loan.name} ${loan.fatherName} ${loan.nic} ${loan.phone} ${loan.address} ${loan.country} ${loan.province} ${loan.division} ${loan.district} ${loan.town} ${loan.tehsil} ${loan.unionCouncil}`
        .toLocaleLowerCase().includes(search);
      const matchesStatus = status === "all" || (status === "active" ? remaining(loan) > 0 : remaining(loan) === 0);
      return matchesSearch && matchesStatus;
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    $("#record-count").textContent = `${visible.length} ریکارڈ`;
    $("#empty-state").hidden = visible.length > 0;
    $("#loan-list").innerHTML = visible.map((loan) => {
      const balance = remaining(loan);
      const paid = balance === 0;
      return `<tr>
        <td data-label="قرض دار"><span class="borrower-name">${escapeHtml(loan.name)}</span>${loan.phone ? `<span class="borrower-phone">${escapeHtml(loan.phone)}</span>` : ""}</td>
        <td class="money" data-label="کل رقم">${amount(loan.totalDue)}</td>
        <td class="money" data-label="وصول">${amount(collected(loan))}</td>
        <td class="money remaining" data-label="بقایا">${amount(balance)}</td>
        <td data-label="اگلی قسط">${paid ? "—" : formatDate(loan.dueDate)}</td>
        <td data-label="حالت"><span class="status ${paid ? "status-paid" : "status-active"}">${paid ? "مکمل ادا" : "فعال"}</span></td>
        <td class="actions-cell"><div class="row-actions">${paid ? "" : `<button class="small-button" data-action="pay" data-id="${escapeHtml(loan.id)}">وصولی</button>`}<button class="small-button" data-action="history" data-id="${escapeHtml(loan.id)}">تفصیل</button></div></td>
      </tr>`;
    }).join("");
    renderCases();
    renderTaawan();
    updateDemoDataButton();
  }

  function renderCases() {
    const search = $("#top-search-input").value.trim().toLocaleLowerCase();
    const status = $("#case-status-filter").value;
    const visible = cases.filter((item) => {
      const relatedPeopleSearch = (item.relatedPeople ?? []).map((person) => `${person.name} ${person.nic}`).join(" ");
      const matchesSearch = `${item.title} ${item.complainant} ${item.fatherName} ${item.nic} ${item.phone} ${item.address} ${item.country} ${item.province} ${item.division} ${item.district} ${item.town} ${item.tehsil} ${item.unionCouncil} ${item.subject} ${item.reference} ${item.legalGuidance ?? ""} ${item.shariahGuidance ?? ""} ${item.decidingMufti ?? ""} ${relatedPeopleSearch}`
        .toLocaleLowerCase().includes(search);
      return matchesSearch && (status === "all" || item.status === status);
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    $("#summary-cases").textContent = cases.length;
    $("#summary-claimed").textContent = amount(cases.reduce((sum, item) => sum + item.claimedAmount, 0));
    $("#summary-open-cases").textContent = cases.filter((item) => item.status !== "closed").length;
    $("#case-record-count").textContent = `${visible.length} کیس`;
    $("#case-empty-state").hidden = visible.length > 0;
    $("#case-list").innerHTML = visible.map((item) => `
      <tr>
        <td data-label="کیس"><span class="borrower-name">${escapeHtml(item.title)}</span><span class="borrower-phone">${escapeHtml(item.caseNumber)}</span></td>
        <td data-label="متاثرہ فرد">${escapeHtml(item.complainant)}</td>
        <td data-label="متعلقہ فرد / ادارہ">${escapeHtml(item.subject || "درج نہیں")}</td>
        <td class="money" data-label="دعویٰ شدہ رقم">${amount(item.claimedAmount)}</td>
        <td data-label="واقعے کی تاریخ">${formatDate(item.incidentDate)}</td>
        <td data-label="حالت">
          <select class="case-status-select" data-case-id="${escapeHtml(item.id)}" aria-label="کیس کی حالت: ${escapeHtml(item.title)}">
            ${Object.entries(caseStatuses).map(([key, label]) => `<option value="${key}" ${item.status === key ? "selected" : ""}>${label}</option>`).join("")}
          </select>
        </td>
        <td class="actions-cell"><button class="small-button case-detail-button" type="button" data-case-id="${escapeHtml(item.id)}">تفصیل</button></td>
      </tr>`).join("");
  }

  function renderTaawan() {
      const caseSelect = taawanForm.elements.caseId;
      const selectedCaseId = caseSelect.value;
      caseSelect.innerHTML = `<option value="">کوئی کیس منسلک نہیں</option>${cases.map((item) =>
        `<option value="${escapeHtml(item.id)}">${escapeHtml(item.caseNumber)} · ${escapeHtml(item.title)}</option>`).join("")}`;
      if (cases.some((item) => item.id === selectedCaseId)) caseSelect.value = selectedCaseId;

      const query = $("#top-search-input").value.trim().toLocaleLowerCase();
      const visible = taawanRecords.filter((record) => {
        const linkedCase = cases.find((item) => item.id === record.caseId);
        return `${record.personName} ${record.nic} ${record.title} ${record.note} ${linkedCase?.caseNumber ?? ""} ${linkedCase?.title ?? ""}`
          .toLocaleLowerCase().includes(query);
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      $("#summary-taawan-count").textContent = taawanRecords.length;
      $("#summary-taawan-total").textContent = amount(taawanRecords.reduce((sum, record) => sum + record.totalAmount, 0));
      $("#summary-taawan-collected").textContent = amount(taawanRecords.reduce((sum, record) => sum + taawanCollected(record), 0));
      $("#summary-taawan-remaining").textContent = amount(taawanRecords.reduce((sum, record) => sum + taawanRemaining(record), 0));
      $("#taawan-record-count").textContent = `${visible.length} ریکارڈ`;
      $("#taawan-empty-state").hidden = visible.length > 0;
      $("#taawan-list").innerHTML = visible.map((record) => {
        const balance = taawanRemaining(record);
        const linkedCase = cases.find((item) => item.id === record.caseId);
        const modeLabel = record.collectionMode === "one_time" ? "ایک بار" : "قسطوں میں";
        return `<tr>
          <td data-label="متعلقہ فرد / عنوان"><span class="borrower-name">${escapeHtml(record.personName)}</span><span class="borrower-phone">${escapeHtml(record.title)}</span></td>
          <td data-label="متعلقہ کیس">${escapeHtml(linkedCase?.caseNumber ?? "منسلک نہیں")}</td>
          <td class="money" data-label="کل رقم">${amount(record.totalAmount)}</td>
          <td class="money" data-label="وصول">${amount(taawanCollected(record))}</td>
          <td class="money remaining" data-label="بقایا">${amount(balance)}</td>
          <td data-label="طریقہ">${modeLabel}</td>
          <td class="actions-cell"><div class="row-actions">${balance > 0 ? `<button class="small-button" data-taawan-action="pay" data-taawan-id="${escapeHtml(record.id)}">وصولی</button>` : ""}<button class="small-button" data-taawan-action="history" data-taawan-id="${escapeHtml(record.id)}">تفصیل</button></div></td>
        </tr>`;
      }).join("");
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 2800);
  }

  loanForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(loanForm);
    const principal = Number(data.get("principal"));
    const totalDue = Number(data.get("totalDue"));
    const installment = Number(data.get("installment"));
    const borrowerNic = normalizeNic(data.get("nic"));
    const borrowerDetails = readPersonFields(data);
    const contactConsent = data.get("contactConsent") === "on";
    const channels = contactConsent ? selectedChannels(loanForm) : [];
    const phone = providerPhone(String(data.get("phone") ?? ""));
    const email = String(data.get("email") ?? "").trim();
    const dueDate = String(data.get("dueDate"));
    if (!Number.isFinite(principal) || !Number.isFinite(totalDue) || !Number.isFinite(installment)
      || principal <= 0 || totalDue < principal || installment <= 0) {
      showToast("رقم درست درج کریں۔ کل قابلِ واپسی رقم اصل قرض سے کم نہیں ہو سکتی۔");
      return;
    }
    if (borrowerNic === null) {
      showToast("شناختی کارڈ نمبر 13 ہندسوں میں درج کریں، مثلاً 12345-1234567-1۔");
      return;
    }
    if (!borrowerDetails) {
      showToast("ذاتی معلومات درست درج کریں۔");
      return;
    }
    if (!validateNotificationContacts({ consent: contactConsent, channels, phone, email })) return;
    if (channels.length > 0 && new Date(`${dueDate}T10:00:00+05:00`).getTime() <= Date.now()) {
      showToast("Reminder شیڈول کرنے کے لیے آئندہ قسط کی تاریخ منتخب کریں۔");
      return;
    }

    if (isCloudSession()) {
      const { error } = await supabase.from("recovery_loans").insert({
        borrower_name: String(data.get("name")).trim(),
        borrower_nic: borrowerNic,
        borrower_father_name: borrowerDetails.fatherName,
        borrower_address: borrowerDetails.address,
        borrower_country: borrowerDetails.country,
        borrower_province: borrowerDetails.province,
        borrower_division: borrowerDetails.division,
        borrower_district: borrowerDetails.district,
        borrower_town: borrowerDetails.town,
        borrower_tehsil: borrowerDetails.tehsil,
        borrower_union_council: borrowerDetails.unionCouncil,
        borrower_phone: phone,
        borrower_email: email,
        principal,
        total_due: totalDue,
        installment_amount: installment,
        due_date: dueDate,
        installment_frequency: String(data.get("frequency")),
        note: String(data.get("note")).trim(),
        contact_consent_at: contactConsent ? new Date().toISOString() : null,
        notification_channels: channels,
      });
      if (error) {
        console.error("Could not save recovery loan", error);
        showToast("قرض محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔");
        return;
      }
      loanForm.reset();
      if (!await refreshCloudRecords()) return;
      showToast(channels.length ? "قرض محفوظ اور reminders شیڈول ہو گئے۔" : "قرض کا ریکارڈ محفوظ ہو گیا۔");
      return;
    }

    const loan = {
      id: crypto.randomUUID(),
      name: String(data.get("name")).trim(),
      nic: borrowerNic,
      ...borrowerDetails,
      phone,
      email,
      principal,
      totalDue,
      installment,
      dueDate,
      frequency: String(data.get("frequency")),
      note: String(data.get("note")).trim(),
      contactConsent,
      channels,
      createdAt: new Date().toISOString(),
      payments: [],
    };
    if (!loan.name) return;
    loans.push(loan);
    if (saveLoans()) {
      loanForm.reset();
      render();
      showToast("قرض کا ریکارڈ محفوظ ہو گیا۔");
    } else {
      loans = loans.filter((item) => item.id !== loan.id);
    }
  });

  caseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(caseForm);
    const relatedPeopleResult = readCasePeople();
    const claimedAmount = Number(data.get("claimedAmount") || 0);
    const category = String(data.get("category"));
    const status = String(data.get("status"));
    const complainantNic = normalizeNic(data.get("nic"));
    const complainantDetails = readPersonFields(data);
    const contactConsent = data.get("contactConsent") === "on";
    const channels = contactConsent ? selectedChannels(caseForm) : [];
    const phone = providerPhone(String(data.get("phone") ?? ""));
    const email = String(data.get("email") ?? "").trim();
    const followUpInput = String(data.get("followUpAt") ?? "");
    const followUpDate = followUpInput ? new Date(`${followUpInput}:00+05:00`) : null;
    const followUpAt = followUpDate && Number.isFinite(followUpDate.getTime())
      ? followUpDate.toISOString()
      : null;
    if (!Number.isFinite(claimedAmount) || claimedAmount < 0
      || !Object.hasOwn(caseCategories, category) || !Object.hasOwn(caseStatuses, status)) {
      showToast("کیس کی معلومات درست درج کریں۔");
      return;
    }
    if (complainantNic === null) {
      showToast("شناختی کارڈ نمبر 13 ہندسوں میں درج کریں، مثلاً 12345-1234567-1۔");
      return;
    }
    if (!complainantDetails) {
      showToast("ذاتی معلومات درست درج کریں۔");
      return;
    }
    if (relatedPeopleResult.error) {
      showToast(relatedPeopleResult.error);
      return;
    }
    if (!validateNotificationContacts({ consent: contactConsent, channels, phone, email })) return;
    if (followUpInput && !followUpAt) {
      showToast("Follow-up کی تاریخ/وقت درست نہیں۔");
      return;
    }
    if (channels.length > 0 && followUpAt && Date.parse(followUpAt) <= Date.now()) {
      showToast("Follow-up reminder کے لیے آئندہ کا وقت منتخب کریں۔");
      return;
    }
    if (contactConsent && channels.length > 0 && !followUpAt) {
      showToast("شیڈول شدہ کیس reminder کے لیے follow-up تاریخ اور وقت منتخب کریں۔");
      return;
    }

    const caseNumber = `CASE-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;
    const item = {
      id: crypto.randomUUID(),
      caseNumber,
      title: String(data.get("title")).trim(),
      complainant: String(data.get("complainant")).trim(),
      nic: complainantNic,
      ...complainantDetails,
      subject: String(data.get("subject")).trim(),
      relatedPeople: relatedPeopleResult.people,
      category,
      claimedAmount,
      incidentDate: String(data.get("incidentDate")),
      status,
      reference: String(data.get("reference")).trim(),
      description: String(data.get("description")).trim(),
      legalGuidance: String(data.get("legalGuidance") ?? "").trim(),
      shariahGuidance: String(data.get("shariahGuidance") ?? "").trim(),
      decidingMufti: String(data.get("decidingMufti") ?? "").trim(),
      phone,
      email,
      followUpAt,
      contactConsent,
      channels,
      createdAt: new Date().toISOString(),
      history: [{ action: "created", at: new Date().toISOString() }],
    };
    if (!item.title || !item.complainant || !item.description) return;

    if (isCloudSession()) {
      const { error } = await supabase.from("recovery_fraud_cases").insert({
        case_number: item.caseNumber,
        title: item.title,
        complainant_name: item.complainant,
        complainant_nic: item.nic,
        complainant_father_name: item.fatherName,
        complainant_address: item.address,
        complainant_country: item.country,
        complainant_province: item.province,
        complainant_division: item.division,
        complainant_district: item.district,
        complainant_town: item.town,
        complainant_tehsil: item.tehsil,
        complainant_union_council: item.unionCouncil,
        related_party: item.subject,
        related_people: item.relatedPeople,
        category: item.category,
        claimed_amount: item.claimedAmount,
        incident_date: item.incidentDate || null,
        status: item.status,
        reference: item.reference,
        description: item.description,
        legal_guidance: item.legalGuidance,
        shariah_guidance: item.shariahGuidance,
        deciding_mufti_name: item.decidingMufti,
        complainant_phone: item.phone,
        complainant_email: item.email,
        follow_up_at: item.followUpAt,
        contact_consent_at: contactConsent ? new Date().toISOString() : null,
        notification_channels: channels,
      });
      if (error) {
        console.error("Could not save fraud case", error);
        showToast("کیس محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔");
        return;
      }
      caseForm.reset();
      $("#case-people-list").innerHTML = "";
      caseForm.elements.claimedAmount.value = "0";
      if (!await refreshCloudRecords()) return;
      showToast(channels.length ? "کیس محفوظ اور follow-up شیڈول ہو گیا۔" : "کیس محفوظ ہو گیا۔");
      return;
    }

    cases.push(item);
    if (saveCases()) {
      caseForm.reset();
      $("#case-people-list").innerHTML = "";
      caseForm.elements.claimedAmount.value = "0";
      render();
      showToast("کیس محفوظ ہو گیا۔");
    } else {
      cases = cases.filter((record) => record.id !== item.id);
    }
  });

  function updateTaawanCollectionFields() {
    const installments = taawanForm.elements.collectionMode.value === "installments";
    $("#taawan-installment-wrap").hidden = !installments;
    $("#taawan-schedule-fields").hidden = !installments;
    taawanForm.elements.installmentAmount.required = installments;
    if (!installments) {
      taawanForm.elements.installmentAmount.value = taawanForm.elements.totalAmount.value;
    }
  }
  taawanForm.elements.collectionMode.addEventListener("change", updateTaawanCollectionFields);
  taawanForm.elements.totalAmount.addEventListener("input", () => {
    if (taawanForm.elements.collectionMode.value === "one_time") {
      taawanForm.elements.installmentAmount.value = taawanForm.elements.totalAmount.value;
    }
  });
  updateTaawanCollectionFields();

  taawanForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(taawanForm);
    const personName = String(data.get("personName") ?? "").trim();
    const nic = normalizeNic(data.get("nic"));
    const title = String(data.get("title") ?? "").trim();
    const collectionMode = String(data.get("collectionMode"));
    const totalAmount = Number(data.get("totalAmount"));
    const installmentAmount = collectionMode === "one_time" ? totalAmount : Number(data.get("installmentAmount"));
    const dueDate = collectionMode === "installments" ? String(data.get("dueDate") ?? "") : "";
    const caseId = String(data.get("caseId") ?? "") || null;
    const frequency = String(data.get("frequency") ?? "monthly");
    const note = String(data.get("note") ?? "").trim();
    const contactConsent = data.get("contactConsent") === "on";
    const channels = contactConsent ? selectedChannels(taawanForm) : [];
    const phone = providerPhone(String(data.get("phone") ?? ""));
    const email = String(data.get("email") ?? "").trim();
    if (nic === null) {
      showToast("شناختی کارڈ نمبر 13 ہندسوں میں درج کریں۔");
      return;
    }
    if (!personName || !title || !Number.isFinite(totalAmount) || totalAmount <= 0
      || !Number.isFinite(installmentAmount) || installmentAmount <= 0 || installmentAmount > totalAmount
      || !["one_time", "installments"].includes(collectionMode)
      || (caseId && !cases.some((item) => item.id === caseId))) {
      showToast("تاوان کی معلومات درست درج کریں۔ قسط کل رقم سے زیادہ نہ ہو۔");
      return;
    }
    if (!dueDate || new Date(`${dueDate}T10:00:00+05:00`).getTime() <= Date.now()) {
      showToast("وصولی یا قسط کی آنے والی تاریخ منتخب کریں۔");
      return;
    }
    if (!validateNotificationContacts({ consent: contactConsent, channels, phone, email })) return;
    const item = {
      id: crypto.randomUUID(),
      personName,
      nic,
      title,
      caseId,
      collectionMode,
      totalAmount,
      installmentAmount,
      dueDate: dueDate || null,
      frequency,
      note,
      phone,
      email,
      contactConsent,
      channels,
      createdAt: new Date().toISOString(),
      payments: [],
    };
    if (isCloudSession()) {
      const { error } = await supabase.from("recovery_taawan").insert({
        person_name: item.personName,
        person_nic: item.nic,
        agreement_title: item.title,
        case_id: item.caseId,
        collection_mode: item.collectionMode,
        total_amount: item.totalAmount,
        installment_amount: item.installmentAmount,
        due_date: item.dueDate,
        installment_frequency: item.frequency,
        note: item.note,
        person_phone: item.phone,
        person_email: item.email,
        contact_consent_at: item.contactConsent ? new Date().toISOString() : null,
        notification_channels: item.channels,
      });
      if (error) {
        console.error("Could not save taawan record", error);
        showToast("تاوان کا ریکارڈ محفوظ نہیں ہو سکا۔ نئی migration چیک کریں۔");
        return;
      }
      taawanForm.reset();
      updateTaawanCollectionFields();
      if (!await refreshCloudRecords()) return;
      showToast("تاوان کا ریکارڈ محفوظ ہو گیا۔");
      return;
    }
    taawanRecords.push(item);
    if (saveTaawanRecords()) {
      taawanForm.reset();
      updateTaawanCollectionFields();
      render();
      showToast("تاوان کا ریکارڈ محفوظ ہو گیا۔");
    } else {
      taawanRecords = taawanRecords.filter((record) => record.id !== item.id);
    }
  });

  $("#loan-list").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const loan = loans.find((item) => item.id === button.dataset.id);
    if (!loan) return;
    if (button.dataset.action === "pay") openPayment(loan);
    if (button.dataset.action === "history") openHistory(loan);
  });

  $("#taawan-list").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-taawan-action]");
    if (!button) return;
    const record = taawanRecords.find((item) => item.id === button.dataset.taawanId);
    if (!record) return;
    if (button.dataset.taawanAction === "pay") openTaawanPayment(record);
    if (button.dataset.taawanAction === "history") openTaawanHistory(record);
  });

  async function openTaawanHistory(record) {
    const linkedCase = cases.find((item) => item.id === record.caseId);
    let jobs = [];
    if (isCloudSession()) {
      const { data, error } = await supabase.from("recovery_notification_jobs")
        .select("channel,event_type,scheduled_for,status,sent_at,last_error_code,recovery_notification_history(status,created_at,error_code)")
        .eq("taawan_id", record.id)
        .order("scheduled_for", { ascending: false });
      if (error) {
        console.error("Could not load taawan notification history", error);
        showToast("تاوان reminder ہسٹری لوڈ نہیں ہو سکی۔");
        return;
      }
      jobs = data ?? [];
    }
    const jobsMarkup = jobs.length
      ? `<h3>Reminder شیڈول / ہسٹری</h3>${jobs.map((job) => {
          const attempts = job.recovery_notification_history ?? [];
          const statusLabel = { pending: "شیڈول", sending: "بھیجا جا رہا ہے", sent: "Provider نے قبول کیا", failed: "ناکام", cancelled: "منسوخ" }[job.status] ?? job.status;
          return `<div class="history-item"><div><strong>${escapeHtml(job.channel.toUpperCase())} · ${escapeHtml(statusLabel)}</strong><small>${new Date(job.scheduled_for).toLocaleString("ur-PK", { timeZone: "Asia/Karachi" })}${attempts.length ? ` · ${attempts.length} کوشش` : ""}</small></div><span>${job.event_type === "taawan_due_soon" ? "ایک دن پہلے" : "مقررہ تاریخ"}</span></div>`;
        }).join("")}`
      : '<p class="form-hint">کوئی اطلاع شیڈول نہیں۔</p>';
    $("#history-title").textContent = `${record.personName} — تاوان ہسٹری`;
    $("#history-content").innerHTML = `
      <div class="history-item"><strong>تاوان کا عنوان</strong><span>${escapeHtml(record.title)}</span></div>
      <div class="history-item"><strong>CNIC</strong><span>${escapeHtml(formatNic(record.nic))}</span></div>
      <div class="history-item"><strong>متعلقہ کیس</strong><span>${escapeHtml(linkedCase?.caseNumber ?? "منسلک نہیں")}</span></div>
      <div class="history-item"><strong>وصولی کا طریقہ</strong><span>${record.collectionMode === "one_time" ? "ایک بار میں" : "قسطوں میں"}</span></div>
      <div class="history-item"><strong>اگلی وصولی</strong><span>${formatDate(record.dueDate)}</span></div>
      <div class="history-item"><strong>کل طے شدہ رقم</strong><span>${amount(record.totalAmount)}</span></div>
      <div class="history-item"><strong>وصول شدہ</strong><span>${amount(taawanCollected(record))}</span></div>
      <div class="history-item"><strong>بقایا</strong><span>${amount(taawanRemaining(record))}</span></div>
      ${record.note ? `<div class="history-item"><strong>نوٹ</strong><span>${escapeHtml(record.note)}</span></div>` : ""}
      <h3>وصولی کی تاریخ</h3>
      ${record.payments.length ? [...record.payments].sort((a, b) => b.date.localeCompare(a.date)).map((payment) => `
        <div class="history-item"><div><strong>${amount(payment.amount)}</strong><small>${escapeHtml(payment.note || "تاوان کی وصولی")}</small></div><span>${formatDate(payment.date)}</span></div>`).join("")
        : '<p class="form-hint">ابھی کوئی وصولی درج نہیں ہوئی۔</p>'}
      ${jobsMarkup}
      <form id="taawan-notification-form" class="preference-form">
        <h3>Reminder رضامندی اور چینلز</h3>
        <label>فون نمبر<input name="phone" type="tel" maxlength="30" value="${escapeHtml(record.phone ?? "")}" /></label>
        <label>Email<input name="email" type="email" maxlength="254" value="${escapeHtml(record.email ?? "")}" /></label>
        <label class="check-row"><input name="contactConsent" type="checkbox" ${record.contactConsent ? "checked" : ""} /> متعلقہ فرد کی واضح رضامندی</label>
        <div class="channel-options">
          <label class="check-row"><input name="channels" type="checkbox" value="sms" ${(record.channels ?? []).includes("sms") ? "checked" : ""} /> SMS</label>
          <label class="check-row"><input name="channels" type="checkbox" value="email" ${(record.channels ?? []).includes("email") ? "checked" : ""} /> Email</label>
          <label class="check-row"><input name="channels" type="checkbox" value="whatsapp" ${(record.channels ?? []).includes("whatsapp") ? "checked" : ""} /> WhatsApp</label>
        </div>
        <button class="button button-outline" type="submit">Reminder ترتیبات محفوظ کریں</button>
      </form>`;
    const preferenceForm = $("#taawan-notification-form");
    setupChannelPreferenceForm(preferenceForm);
    preferenceForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const preferenceData = new FormData(preferenceForm);
      const phone = providerPhone(String(preferenceData.get("phone") ?? ""));
      const email = String(preferenceData.get("email") ?? "").trim();
      const contactConsent = preferenceData.get("contactConsent") === "on";
      const channels = contactConsent ? selectedChannels(preferenceForm) : [];
      if (!validateNotificationContacts({ consent: contactConsent, channels, phone, email })) return;
      if (isCloudSession()) {
        const { data: updated, error } = await supabase.from("recovery_taawan")
          .update({
            person_phone: phone,
            person_email: email,
            contact_consent_at: contactConsent ? new Date().toISOString() : null,
            notification_channels: channels,
          })
          .eq("id", record.id)
          .select("id")
          .maybeSingle();
        if (error || !updated) {
          if (error) console.error("Could not update taawan notification preferences", error);
          showToast("Reminder ترتیبات محفوظ نہیں ہو سکیں۔");
          return;
        }
      }
      const previous = {
        phone: record.phone,
        email: record.email,
        contactConsent: record.contactConsent,
        channels: record.channels,
      };
      Object.assign(record, { phone, email, contactConsent, channels });
      const saved = isCloudSession() ? await refreshCloudRecords() : saveTaawanRecords();
      if (saved) {
        $("#history-dialog").close();
        showToast(isCloudSession()
          ? channels.length ? "تاوان reminder ترتیبات اپ ڈیٹ؛ اہل آئندہ reminders شیڈول ہو گئے۔" : "تاوان reminder ترتیبات اپ ڈیٹ ہو گئیں۔"
          : "ترتیبات محفوظ؛ Local mode میں خودکار reminders بند ہیں۔");
      } else {
        Object.assign(record, previous);
      }
    });
    $("#history-dialog").showModal();
  }

  function openPayment(loan) {
    paymentForm.reset();
    paymentForm.elements.recordType.value = "loan";
    $("#payment-error").textContent = "";
    paymentForm.elements.loanId.value = loan.id;
    paymentForm.elements.taawanId.value = "";
    paymentForm.elements.amount.max = remaining(loan).toFixed(2);
    paymentForm.elements.amount.placeholder = loan.installment.toFixed(2);
    paymentForm.elements.date.value = new Date().toISOString().slice(0, 10);
    $("#payment-title").textContent = `${loan.name} — وصولی`;
    $("#payment-balance").textContent = `بقایا رقم: ${amount(remaining(loan))} · طے شدہ قسط: ${amount(loan.installment)}`;
    paymentDialog.showModal();
  }

  function openTaawanPayment(record) {
    paymentForm.reset();
    paymentForm.elements.recordType.value = "taawan";
    paymentForm.elements.loanId.value = "";
    paymentForm.elements.taawanId.value = record.id;
    $("#payment-error").textContent = "";
    paymentForm.elements.amount.max = taawanRemaining(record).toFixed(2);
    paymentForm.elements.amount.placeholder = record.installmentAmount.toFixed(2);
    paymentForm.elements.date.value = new Date().toISOString().slice(0, 10);
    $("#payment-title").textContent = `${record.personName} — تاوان وصولی`;
    $("#payment-balance").textContent = `بقایا رقم: ${amount(taawanRemaining(record))} · طے شدہ قسط: ${amount(record.installmentAmount)}`;
    paymentDialog.showModal();
  }

  paymentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(paymentForm);
    const recordType = String(data.get("recordType"));
    const loan = recordType === "loan" ? loans.find((item) => item.id === data.get("loanId")) : null;
    const taawanRecord = recordType === "taawan"
      ? taawanRecords.find((item) => item.id === data.get("taawanId"))
      : null;
    const balance = loan ? remaining(loan) : taawanRecord ? taawanRemaining(taawanRecord) : 0;
    const paymentAmount = Number(data.get("amount"));
    const date = String(data.get("date"));
    if ((!loan && !taawanRecord) || !Number.isFinite(paymentAmount) || paymentAmount <= 0 || paymentAmount > balance) {
      $("#payment-error").textContent = "وصولی کی رقم درست درج کریں؛ یہ بقایا رقم سے زیادہ نہیں ہو سکتی۔";
      return;
    }
    if (!date) {
      $("#payment-error").textContent = "وصولی کی تاریخ درج کریں۔";
      return;
    }
    if (isCloudSession()) {
      const { error } = loan
        ? await supabase.rpc("record_recovery_loan_payment", {
          p_loan_id: loan.id,
          p_amount: paymentAmount,
          p_paid_at: date,
          p_note: String(data.get("note")).trim(),
        })
        : await supabase.rpc("record_recovery_taawan_payment", {
          p_taawan_id: taawanRecord.id,
          p_amount: paymentAmount,
          p_paid_at: date,
          p_note: String(data.get("note")).trim(),
        });
      if (error) {
        console.error("Could not save recovery payment", error);
        $("#payment-error").textContent = "ادائیگی محفوظ نہیں ہوئی۔ بقایا رقم دوبارہ چیک کریں۔";
        return;
      }
      paymentDialog.close();
      if (!await refreshCloudRecords()) return;
      showToast("وصولی محفوظ ہو گئی۔");
      return;
    }

    const record = loan ?? taawanRecord;
    const previousTaawanDueDate = taawanRecord?.dueDate;
    record.payments.push({
      id: crypto.randomUUID(),
      amount: paymentAmount,
      date,
      note: String(data.get("note")).trim(),
      createdAt: new Date().toISOString(),
    });
    if (taawanRecord) {
      if (taawanRemaining(taawanRecord) === 0) taawanRecord.dueDate = null;
      else if (taawanRecord.collectionMode === "installments") taawanRecord.dueDate = nextTaawanDueDate(taawanRecord);
    }
    const saved = loan ? saveLoans() : saveTaawanRecords();
    if (saved) {
      paymentDialog.close();
      render();
      showToast("وصولی محفوظ ہو گئی۔");
    } else {
      record.payments.pop();
      if (taawanRecord) taawanRecord.dueDate = previousTaawanDueDate;
    }
  });

  async function openHistory(loan) {
    $("#history-title").textContent = `${loan.name} — ادائیگیوں کی تاریخ`;
    const content = $("#history-content");
    let jobs = [];
    if (isCloudSession()) {
      const { data, error } = await supabase.from("recovery_notification_jobs")
        .select("channel,event_type,scheduled_for,status,sent_at,last_error_code")
        .eq("loan_id", loan.id)
        .order("scheduled_for", { ascending: false });
      if (error) {
        console.error("Could not load loan notification history", error);
        showToast("Reminder history لوڈ نہیں ہو سکی۔");
        return;
      }
      jobs = data ?? [];
    }
    const personDetailsMarkup = [
      ["ولدیت", loan.fatherName],
      ["پتہ", loan.address],
      ["ملک", loan.country],
      ["صوبہ", loan.province],
      ["ڈویژن", loan.division],
      ["ضلع", loan.district],
      ["ٹاؤن / شہر", loan.town],
      ["تحصیل", loan.tehsil],
      ["یونین کونسل", loan.unionCouncil],
    ].map(([label, value]) => `
      <div class="history-item"><strong>${label}</strong><span>${escapeHtml(value || "درج نہیں")}</span></div>`).join("");
    const nicMarkup = `<div class="history-item"><strong>NIC/CNIC</strong><span>${escapeHtml(formatNic(loan.nic))}</span></div>`;
    const paymentsMarkup = loan.payments.length
      ? [...loan.payments].sort((a, b) => b.date.localeCompare(a.date)).map((payment) => `
          <div class="history-item">
            <div><strong>${amount(payment.amount)}</strong><small>${escapeHtml(payment.note || "قسط کی وصولی")}</small></div>
            <span>${formatDate(payment.date)}</span>
          </div>`).join("")
      : '<p class="form-hint">ابھی کوئی وصولی درج نہیں ہوئی۔</p>';
    const jobsMarkup = jobs.length
      ? `<h3>Reminder شیڈول / ہسٹری</h3>${jobs.map((job) => {
          const statusLabel = { pending: "شیڈول", sending: "بھیجا جا رہا ہے", sent: "Provider نے قبول کیا", failed: "ناکام", cancelled: "منسوخ" }[job.status] ?? job.status;
          return `<div class="history-item">
            <div><strong>${escapeHtml(job.channel.toUpperCase())} · ${escapeHtml(statusLabel)}</strong>
              <small>${job.scheduled_for ? new Date(job.scheduled_for).toLocaleString("ur-PK", { timeZone: "Asia/Karachi" }) : ""}</small>
            </div>
            <span>${escapeHtml(job.event_type === "loan_due_soon" ? "ایک دن پہلے" : "مقررہ تاریخ")}</span>
          </div>`;
        }).join("")}`
      : "";
    content.innerHTML = `${nicMarkup}${personDetailsMarkup}${paymentsMarkup}${jobsMarkup}
      <form id="loan-notification-form" class="preference-form">
        <h3>Reminder رضامندی اور چینلز</h3>
        <label class="check-row"><input name="contactConsent" type="checkbox" ${loan.contactConsent ? "checked" : ""} /> قرض لینے والے کی واضح رضامندی</label>
        <div class="channel-options">
          <label class="check-row"><input name="channels" type="checkbox" value="sms" ${(loan.channels ?? []).includes("sms") ? "checked" : ""} /> SMS</label>
          <label class="check-row"><input name="channels" type="checkbox" value="email" ${(loan.channels ?? []).includes("email") ? "checked" : ""} /> Email</label>
          <label class="check-row"><input name="channels" type="checkbox" value="whatsapp" ${(loan.channels ?? []).includes("whatsapp") ? "checked" : ""} /> WhatsApp</label>
        </div>
        <button class="button button-outline" type="submit">Reminder ترتیبات محفوظ کریں</button>
      </form>`;
    const preferenceForm = $("#loan-notification-form");
    setupChannelPreferenceForm(preferenceForm);
    preferenceForm.addEventListener("submit", async (formEvent) => {
      formEvent.preventDefault();
      const preferenceData = new FormData(preferenceForm);
      const contactConsent = preferenceData.get("contactConsent") === "on";
      const channels = contactConsent ? selectedChannels(preferenceForm) : [];
      if (!validateNotificationContacts({ consent: contactConsent, channels, phone: loan.phone, email: loan.email })) return;
      if (channels.length > 0 && !loan.dueDate) {
        showToast("Reminder شیڈول کرنے کے لیے اگلی قسط کی تاریخ درج کریں۔");
        return;
      }
      if (isCloudSession()) {
        const { data: updated, error: updateError } = await supabase.from("recovery_loans")
          .update({
            contact_consent_at: contactConsent ? new Date().toISOString() : null,
            notification_channels: channels,
          })
          .eq("id", loan.id)
          .select("id")
          .maybeSingle();
        if (updateError || !updated) {
          if (updateError) console.error("Could not update loan notification preferences", updateError);
          showToast("Reminder ترتیبات محفوظ نہیں ہو سکیں۔");
          return;
        }
        await loadCloudRecords();
        $("#history-dialog").close();
        showToast(channels.length ? "Loan reminders شیڈول ہو گئے۔" : "Loan reminders اپ ڈیٹ ہو گئے۔");
        return;
      }
      const previous = { contactConsent: loan.contactConsent, channels: loan.channels };
      loan.contactConsent = contactConsent;
      loan.channels = channels;
      if (saveLoans()) {
        render();
        $("#history-dialog").close();
        showToast("Reminder ترتیبات محفوظ ہو گئیں۔");
      } else {
        Object.assign(loan, previous);
      }
    });
    $("#history-dialog").showModal();
  }

  $("#add-case-person").addEventListener("click", () => {
    if ($("#case-people-list").children.length >= 25) {
      showToast("ایک کیس میں زیادہ سے زیادہ 25 شامل افراد درج کیے جا سکتے ہیں۔");
      return;
    }
    addCasePersonRow();
  });
  $("#case-people-list").addEventListener("click", (event) => {
    const removeButton = event.target.closest(".case-person-remove");
    if (removeButton) removeButton.closest(".case-person-row").remove();
  });
  $("#top-search-input").addEventListener("input", render);
  $("#status-filter").addEventListener("change", render);
  $("#case-status-filter").addEventListener("change", renderCases);
  $("#demo-data-button").addEventListener("click", () => {
    if (supabase) return;
    const hasDemoData = loans.some((loan) => loan.demoRecord)
      || cases.some((item) => item.demoRecord);
    if (hasDemoData) {
      if (!window.confirm("صرف ڈیمو کی 5 قرض اور 5 کیس انٹریاں ہٹائیں؟ آپ کے اصل ریکارڈ محفوظ رہیں گے۔")) return;
      const previousLoans = loans;
      const previousCases = cases;
      loans = loans.filter((loan) => !loan.demoRecord);
      cases = cases.filter((item) => !item.demoRecord);
      if (!saveLoans()) {
        loans = previousLoans;
        cases = previousCases;
        return;
      }
      if (!saveCases()) {
        loans = previousLoans;
        cases = previousCases;
        saveLoans();
        return;
      }
      render();
      showToast("ڈیمو انٹریاں ہٹا دی گئیں؛ اصل ریکارڈ محفوظ ہیں۔");
      return;
    }

    if (!window.confirm("5 ڈیمو قرض اور 5 ڈیمو کیس شامل ہوں گے۔ موجودہ ریکارڈ محفوظ رہیں گے؛ کوئی حقیقی فون یا NIC شامل نہیں ہوگا۔")) return;
    const previousLoans = loans;
    const previousCases = cases;
    loans = [...loans, ...createDemoLoans()];
    cases = [...cases, ...createDemoCases()];
    if (!saveLoans()) {
      loans = previousLoans;
      cases = previousCases;
      return;
    }
    if (!saveCases()) {
      loans = previousLoans;
      cases = previousCases;
      saveLoans();
      return;
    }
    render();
    showToast("5 ڈیمو قرض اور 5 ڈیمو کیس شامل ہو گئے۔");
  });
  $("#case-list").addEventListener("change", async (event) => {
    const select = event.target.closest("select[data-case-id]");
    if (!select || !Object.hasOwn(caseStatuses, select.value)) return;
    const item = cases.find((record) => record.id === select.dataset.caseId);
    if (!item || item.status === select.value) return;
    const previousStatus = item.status;
    if (isCloudSession()) {
      const { data: updated, error } = await supabase.from("recovery_fraud_cases")
        .update({ status: select.value })
        .eq("id", item.id)
        .select("id")
        .maybeSingle();
      if (error || !updated) {
        if (error) console.error("Could not update fraud case status", error);
        showToast("کیس کی حالت اپ ڈیٹ نہیں ہو سکی۔");
        renderCases();
        return;
      }
      item.status = select.value;
      item.history.push({ action: "status_changed", from: previousStatus, to: item.status, at: new Date().toISOString() });
      renderCases();
      showToast("کیس کی حالت اپ ڈیٹ ہو گئی۔");
      return;
    }

    item.status = select.value;
    item.history ??= [];
    item.history.push({ action: "status_changed", from: previousStatus, to: item.status, at: new Date().toISOString() });
    if (saveCases()) {
      renderCases();
      showToast("کیس کی حالت اپ ڈیٹ ہو گئی۔");
    } else {
      item.status = previousStatus;
      renderCases();
    }
  });
  $("#case-list").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-case-id]");
    if (!button) return;
    const item = cases.find((record) => record.id === button.dataset.caseId);
    if (!item) return;
    let history = item.history ?? [];
    let notificationJobs = [];
    if (isCloudSession()) {
      const { data: historyRows, error: historyError } = await supabase.from("recovery_case_history")
        .select("action,details,created_at")
        .eq("case_id", item.id)
        .order("created_at", { ascending: false });
      if (historyError) {
        console.error("Could not load fraud case history", historyError);
        showToast("کیس ہسٹری لوڈ نہیں ہو سکی۔");
        return;
      }
      history = historyRows ?? [];
      const { data: jobs, error: jobsError } = await supabase.from("recovery_notification_jobs")
        .select("id,channel,event_type,scheduled_for,status,sent_at,last_error_code,recovery_notification_history(status,created_at,error_code)")
        .eq("case_id", item.id)
        .order("scheduled_for", { ascending: false });
      if (jobsError) {
        console.error("Could not load case notification history", jobsError);
        showToast("Notification history لوڈ نہیں ہو سکی۔");
        return;
      }
      notificationJobs = jobs ?? [];
    }

    const historyDescription = (entry) => {
      const details = entry.details ?? entry;
      if (entry.action === "created") return "کیس درج کیا گیا";
      if (entry.action === "status_changed") {
        return `حالت تبدیل: ${caseStatuses[details.from] ?? details.from} ← ${caseStatuses[details.to] ?? details.to}`;
      }
      if (entry.action === "follow_up_scheduled") return "Follow-up شیڈول تبدیل ہوا";
      if (entry.action === "notification_sent") return `${details.channel} پر اطلاع بھیجی گئی`;
      if (entry.action === "notification_retrying") return `${details.channel} اطلاع ناکام؛ دوبارہ کوشش شیڈول`;
      if (entry.action === "notification_failed") return `${details.channel} اطلاع بھیجنے میں ناکامی`;
      if (entry.action === "notification_preferences_updated") return "Notification رضامندی یا شیڈول اپ ڈیٹ ہوا";
      return "کیس اپ ڈیٹ";
    };
    const historyMarkup = history.length
      ? `<div class="history-list">${history.map((entry) => `
          <div class="history-item">
            <div><strong>${escapeHtml(historyDescription(entry))}</strong></div>
            <span>${new Date(entry.created_at ?? entry.at).toLocaleString("ur-PK", { timeZone: "Asia/Karachi" })}</span>
          </div>`).join("")}</div>`
      : '<p class="form-hint">ابھی کوئی ہسٹری نہیں۔</p>';
    const notificationMarkup = notificationJobs.length
      ? `<div class="history-list">${notificationJobs.map((job) => {
          const attempts = job.recovery_notification_history ?? [];
          const statusLabel = { pending: "شیڈول", sending: "بھیجا جا رہا ہے", sent: "Provider نے قبول کیا", failed: "ناکام", cancelled: "منسوخ" }[job.status] ?? job.status;
          return `<div class="history-item">
            <div><strong>${escapeHtml(job.channel.toUpperCase())} · ${escapeHtml(statusLabel)}</strong>
              <small>${job.scheduled_for ? new Date(job.scheduled_for).toLocaleString("ur-PK", { timeZone: "Asia/Karachi" }) : ""}${attempts.length ? ` · ${attempts.length} کوشش` : ""}</small>
            </div>
            <span>${escapeHtml(job.event_type === "case_follow_up" ? "Follow-up" : "یاددہانی")}</span>
          </div>`;
        }).join("")}</div>`
      : '<p class="form-hint">کوئی اطلاع شیڈول نہیں۔</p>';
    const relatedPeopleMarkup = (item.relatedPeople ?? []).length
      ? item.relatedPeople.map((person, index) => `
          <div><dt>شامل فرد ${index + 1}</dt><dd>${escapeHtml(person.name)} · CNIC: ${escapeHtml(formatNic(person.nic))}</dd></div>`).join("")
      : '<div><dt>کیس میں شامل افراد</dt><dd>درج نہیں</dd></div>';

    $("#case-detail-title").textContent = `${item.caseNumber} — ${item.title}`;
    $("#case-detail-content").innerHTML = `
      <dl class="case-detail-grid">
        <div><dt>متاثرہ فرد / درخواست گزار</dt><dd>${escapeHtml(item.complainant)}</dd></div>
        <div><dt>ولدیت</dt><dd>${escapeHtml(item.fatherName || "درج نہیں")}</dd></div>
        <div><dt>شناختی کارڈ نمبر (NIC/CNIC)</dt><dd>${escapeHtml(formatNic(item.nic))}</dd></div>
        <div><dt>پتہ</dt><dd>${escapeHtml(item.address || "درج نہیں")}</dd></div>
        <div><dt>ملک</dt><dd>${escapeHtml(item.country || "درج نہیں")}</dd></div>
        <div><dt>صوبہ</dt><dd>${escapeHtml(item.province || "درج نہیں")}</dd></div>
        <div><dt>ڈویژن</dt><dd>${escapeHtml(item.division || "درج نہیں")}</dd></div>
        <div><dt>ضلع</dt><dd>${escapeHtml(item.district || "درج نہیں")}</dd></div>
        <div><dt>ٹاؤن / شہر</dt><dd>${escapeHtml(item.town || "درج نہیں")}</dd></div>
        <div><dt>تحصیل</dt><dd>${escapeHtml(item.tehsil || "درج نہیں")}</dd></div>
        <div><dt>یونین کونسل (UC)</dt><dd>${escapeHtml(item.unionCouncil || "درج نہیں")}</dd></div>
        <div><dt>متعلقہ فرد / ادارہ</dt><dd>${escapeHtml(item.subject || "درج نہیں")}</dd></div>
        ${relatedPeopleMarkup}
        <div><dt>قسم</dt><dd>${caseCategories[item.category] ?? caseCategories.other}</dd></div>
        <div><dt>دعویٰ شدہ رقم</dt><dd>${amount(item.claimedAmount)}</dd></div>
        <div><dt>واقعے کی تاریخ</dt><dd>${formatDate(item.incidentDate)}</dd></div>
        <div><dt>حالت</dt><dd>${caseStatuses[item.status] ?? "نیا"}</dd></div>
        <div><dt>حوالہ</dt><dd>${escapeHtml(item.reference || "درج نہیں")}</dd></div>
        <div class="detail-description"><dt>واقعے کی تفصیل</dt><dd>${escapeHtml(item.description)}</dd></div>
        <div class="detail-description"><dt>Legal رہنمائی</dt><dd>${escapeHtml(item.legalGuidance || "درج نہیں")}</dd></div>
        <div class="detail-description"><dt>شرعی رہنمائی</dt><dd>${escapeHtml(item.shariahGuidance || "درج نہیں")}</dd></div>
        <div><dt>فیصلہ دینے والے مفتی کا نام</dt><dd>${escapeHtml(item.decidingMufti || "درج نہیں")}</dd></div>
      </dl>
      <section class="detail-history"><h3>کیس ہسٹری</h3>${historyMarkup}</section>
      <section class="detail-history"><h3>پیغام شیڈول / ہسٹری</h3>${notificationMarkup}</section>
      <form id="case-notification-form" class="preference-form">
        <h3>اگلا follow-up reminder</h3>
        <label>وقت (پاکستان وقت)<input name="followUpAt" type="datetime-local" value="${escapeHtml(formatPKDateTimeInput(item.followUpAt))}" /></label>
        <label class="check-row"><input name="contactConsent" type="checkbox" ${item.contactConsent ? "checked" : ""} /> درخواست گزار کی واضح رضامندی</label>
        <div class="channel-options">
          <label class="check-row"><input name="channels" type="checkbox" value="sms" ${item.channels.includes("sms") ? "checked" : ""} /> SMS</label>
          <label class="check-row"><input name="channels" type="checkbox" value="email" ${item.channels.includes("email") ? "checked" : ""} /> Email</label>
          <label class="check-row"><input name="channels" type="checkbox" value="whatsapp" ${item.channels.includes("whatsapp") ? "checked" : ""} /> WhatsApp</label>
        </div>
        <button class="button button-outline" type="submit">Reminder ترتیبات محفوظ کریں</button>
      </form>`;
    const preferenceForm = $("#case-notification-form");
    setupChannelPreferenceForm(preferenceForm);
    preferenceForm.addEventListener("submit", async (formEvent) => {
      formEvent.preventDefault();
      const preferenceData = new FormData(preferenceForm);
      const contactConsent = preferenceData.get("contactConsent") === "on";
      const channels = contactConsent ? selectedChannels(preferenceForm) : [];
      const phone = item.phone ?? "";
      const email = item.email ?? "";
      const followUpInput = String(preferenceData.get("followUpAt") ?? "");
      const followUpDate = followUpInput ? new Date(`${followUpInput}:00+05:00`) : null;
      const followUpAt = followUpDate && Number.isFinite(followUpDate.getTime())
        ? followUpDate.toISOString()
        : null;
      if (!validateNotificationContacts({ consent: contactConsent, channels, phone, email })) return;
      if (followUpInput && !followUpAt) {
        showToast("Follow-up کی تاریخ/وقت درست نہیں۔");
        return;
      }
      if (channels.length > 0 && followUpAt && Date.parse(followUpAt) <= Date.now()) {
        showToast("Follow-up reminder کے لیے آئندہ کا وقت منتخب کریں۔");
        return;
      }
      if (contactConsent && channels.length > 0 && !followUpAt) {
        showToast("شیڈول شدہ reminder کے لیے follow-up تاریخ اور وقت منتخب کریں۔");
        return;
      }
      const previous = {
        followUpAt: item.followUpAt,
        contactConsent: item.contactConsent,
        channels: item.channels,
      };
      if (isCloudSession()) {
        const { data: updated, error: updateError } = await supabase.from("recovery_fraud_cases")
          .update({
            follow_up_at: followUpAt,
            contact_consent_at: contactConsent ? new Date().toISOString() : null,
            notification_channels: channels,
          })
          .eq("id", item.id)
          .select("id")
          .maybeSingle();
        if (updateError || !updated) {
          if (updateError) console.error("Could not update case notification preferences", updateError);
          showToast("Reminder ترتیبات محفوظ نہیں ہو سکیں۔");
          return;
        }
        if (!await refreshCloudRecords()) return;
        $("#case-detail-dialog").close();
        showToast(channels.length ? "Case follow-up reminder شیڈول ہو گیا۔" : "Case notifications اپ ڈیٹ ہو گئیں۔");
        return;
      }
      item.followUpAt = followUpAt;
      item.contactConsent = contactConsent;
      item.channels = channels;
      item.history ??= [];
      item.history.push({ action: "notification_preferences_updated", at: new Date().toISOString() });
      if (saveCases()) {
        renderCases();
        $("#case-detail-dialog").close();
        showToast(channels.length ? "Case follow-up reminder محفوظ ہو گیا۔" : "Case notifications اپ ڈیٹ ہو گئیں۔");
      } else {
        Object.assign(item, previous);
      }
    });
    $("#case-detail-dialog").showModal();
  });
  $("#close-payment").addEventListener("click", () => paymentDialog.close());
  $("#cancel-payment").addEventListener("click", () => paymentDialog.close());
  $("#close-history").addEventListener("click", () => $("#history-dialog").close());
  $("#close-case-detail").addEventListener("click", () => $("#case-detail-dialog").close());
  document.querySelectorAll(".section-tab").forEach((tab) => {
    tab.addEventListener("click", () => setActiveView(tab.dataset.view));
  });
  document.querySelectorAll(".notification-options").forEach((fieldset) => {
    const form = fieldset.closest("form");
    const consent = fieldset.querySelector('input[name="contactConsent"]');
    const channelInputs = fieldset.querySelectorAll('input[name="channels"]');
    const updateChannelAccess = () => {
      channelInputs.forEach((input) => { input.disabled = !consent.checked; });
    };
    consent.addEventListener("change", updateChannelAccess);
    updateChannelAccess();
    form.addEventListener("reset", () => setTimeout(updateChannelAccess, 0));
  });

  $("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!supabase) return;
    $("#auth-error").textContent = "";
    $("#auth-submit").disabled = true;
    const data = new FormData(event.currentTarget);
    try {
      const email = String(data.get("email")).trim();
      const password = String(data.get("password"));
      const result = await supabase.auth.signInWithPassword({ email, password });
      if (result.error) {
        $("#auth-error").textContent = result.error.message;
      }
    } catch (error) {
      console.error("Recovery sign-in failed", error);
      $("#auth-error").textContent = "سائن اِن نہیں ہو سکا۔ دوبارہ کوشش کریں۔";
    } finally {
      $("#auth-submit").disabled = false;
    }
  });
  $("#signout-button").addEventListener("click", async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error("Recovery sign-out failed", error);
      showToast("سائن آؤٹ نہیں ہو سکا۔");
    }
  });

  async function initializeApp() {
    if (!supabase) {
      updateAppAccess();
      render();
      return;
    }
    updateAppAccess();
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.error("Could not read Recovery session", error);
      $("#auth-error").textContent = "سائن اِن سیشن نہیں پڑھا جا سکا۔";
      return;
    }
    session = data.session;
    updateAppAccess();
    if (session) {
      try {
        if (!await refreshCloudRecords()) return;
      } catch (loadError) {
        console.error("Could not load Recovery records", loadError);
        showToast("Cloud ریکارڈ لوڈ نہیں ہوئے۔ Database migration چیک کریں۔");
      }
    }
    supabase.auth.onAuthStateChange((_event, nextSession) => {
      session = nextSession;
      updateAppAccess();
      if (session) {
        queueMicrotask(() => loadCloudRecords().catch((loadError) => {
          console.error("Could not refresh Recovery records", loadError);
          showToast("Cloud ریکارڈ اپ ڈیٹ نہیں ہو سکے۔");
        }));
      } else {
        loans = loadLoans();
        cases = loadCases();
        taawanRecords = loadTaawanRecords();
        render();
      }
    });
  }

  initializeLocationSearch("loan-form", "loan-country-options", "loan-province-options", "loan-division-options", "loan-district-options");
  initializeLocationSearch("case-form", "case-country-options", "case-province-options", "case-division-options", "case-district-options");

  const importSchemas = {
    loans: {
      sheet: "Loans",
      headers: ["recordId", "name", "nic", "fatherName", "address", "country", "province", "division", "district", "town", "tehsil", "unionCouncil", "phone", "email", "principal", "totalDue", "installment", "dueDate", "frequency", "note", "createdAt", "paymentsJson"],
    },
    cases: {
      sheet: "Cases",
      headers: ["recordId", "caseNumber", "title", "complainant", "nic", "fatherName", "address", "country", "province", "division", "district", "town", "tehsil", "unionCouncil", "subject", "relatedPeopleJson", "category", "claimedAmount", "incidentDate", "status", "reference", "description", "legalGuidance", "shariahGuidance", "decidingMufti", "phone", "email", "followUpAt", "createdAt", "historyJson"],
    },
    taawan: {
      sheet: "Taawan",
      headers: ["recordId", "personName", "nic", "title", "caseNumber", "collectionMode", "totalAmount", "installmentAmount", "dueDate", "frequency", "note", "phone", "email", "createdAt", "paymentsJson"],
    },
  };
  const viewTypes = { "loans-view": "loans", "cases-view": "cases", "taawan-view": "taawan" };

  function recordToImportRow(type, record) {
    const row = { ...record, recordId: record.id };
    if (type === "cases") {
      row.relatedPeopleJson = JSON.stringify(record.relatedPeople ?? []);
      row.historyJson = JSON.stringify(record.history ?? []);
    } else {
      row.paymentsJson = JSON.stringify(record.payments ?? []);
    }
    if (type === "taawan") {
      row.caseNumber = cases.find((item) => item.id === record.caseId)?.caseNumber ?? "";
    }
    return row;
  }

  function activeImportType() {
    return viewTypes[activeView];
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function sheetRowsFor(type, records) {
    return records.map((record) => {
      const row = recordToImportRow(type, record);
      return importSchemas[type].headers.map((header) => row[header] ?? "");
    });
  }

  async function downloadWorkbook(type, records, template = false) {
    const { default: XlsxPopulate } = await import("xlsx-populate/browser/xlsx-populate.js");
    const workbook = await XlsxPopulate.fromBlankAsync();
    const categories = type ? [type] : Object.keys(importSchemas);
    categories.forEach((category, index) => {
      const schema = importSchemas[category];
      const sheet = index === 0 ? workbook.sheet(0).name(schema.sheet) : workbook.addSheet(schema.sheet);
      schema.headers.forEach((header, column) => sheet.cell(1, column + 1).value(header));
      if (!template) {
        sheetRowsFor(category, records[category]).forEach((row, rowIndex) => {
          row.forEach((value, column) => sheet.cell(rowIndex + 2, column + 1).value(value));
        });
      }
    });
    if (!template && type === "loans") {
      const sheet = workbook.addSheet("LoanPayments");
      ["recordId", "amount", "date", "note"].forEach((header, column) => sheet.cell(1, column + 1).value(header));
      let rowNumber = 2;
      loans.forEach((loan) => loan.payments.forEach((payment) => {
        [loan.id, payment.amount, payment.date, payment.note ?? ""]
          .forEach((value, column) => sheet.cell(rowNumber, column + 1).value(value));
        rowNumber += 1;
      }));
    } else if (!template && type === "cases") {
      const peopleSheet = workbook.addSheet("CasePeople");
      ["caseNumber", "name", "nic"].forEach((header, column) => peopleSheet.cell(1, column + 1).value(header));
      let rowNumber = 2;
      cases.forEach((item) => (item.relatedPeople ?? []).forEach((person) => {
        [item.caseNumber, person.name, person.nic].forEach((value, column) => peopleSheet.cell(rowNumber, column + 1).value(value));
        rowNumber += 1;
      }));
      const historySheet = workbook.addSheet("CaseHistory");
      ["caseNumber", "action", "at", "detailsJson"].forEach((header, column) => historySheet.cell(1, column + 1).value(header));
      rowNumber = 2;
      cases.forEach((item) => (item.history ?? []).forEach((entry) => {
        [item.caseNumber, entry.action, entry.at ?? entry.created_at ?? "", JSON.stringify(entry.details ?? {})]
          .forEach((value, column) => historySheet.cell(rowNumber, column + 1).value(value));
        rowNumber += 1;
      }));
    } else if (!template && type === "taawan") {
      const sheet = workbook.addSheet("TaawanPayments");
      ["recordId", "amount", "date", "note"].forEach((header, column) => sheet.cell(1, column + 1).value(header));
      let rowNumber = 2;
      taawanRecords.forEach((record) => record.payments.forEach((payment) => {
        [record.id, payment.amount, payment.date, payment.note ?? ""]
          .forEach((value, column) => sheet.cell(rowNumber, column + 1).value(value));
        rowNumber += 1;
      }));
    }
    const content = await workbook.outputAsync();
    const filename = template
      ? "recovery-import-template.xlsx"
      : `recovery-${type}-report-${new Date().toISOString().slice(0, 10)}.xlsx`;
    downloadBlob(new Blob([content], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
  }

  function quoteCsv(value) {
    const text = typeof value === "string" ? value : String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsvTemplate(type) {
    const csv = `\uFEFF${importSchemas[type].headers.map(quoteCsv).join(",")}\r\n`;
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `recovery-${type}-import-template.csv`);
  }

  function printableRows(type) {
    if (type === "loans") return loans.map((record) => [
      record.name, record.nic, record.phone, record.country, record.province,
      record.totalDue, collected(record), remaining(record), record.dueDate,
    ]);
    if (type === "cases") return cases.map((record) => [
      record.caseNumber, record.title, record.complainant, record.nic,
      record.category, record.claimedAmount, record.status, record.incidentDate,
    ]);
    return taawanRecords.map((record) => [
      record.personName, record.nic, record.title,
      cases.find((item) => item.id === record.caseId)?.caseNumber ?? "",
      record.totalAmount, taawanCollected(record), taawanRemaining(record), record.dueDate,
    ]);
  }

  function printReport() {
    const type = activeImportType();
    const headers = type === "loans"
      ? ["نام", "CNIC", "فون", "ملک", "صوبہ", "کل رقم", "وصول شدہ", "بقایا", "اگلی تاریخ"]
      : type === "cases"
        ? ["کیس نمبر", "عنوان", "درخواست گزار", "CNIC", "قسم", "دعویٰ", "حالت", "واقعے کی تاریخ"]
        : ["نام", "CNIC", "معاہدہ", "متعلقہ کیس", "کل رقم", "وصول شدہ", "بقایا", "اگلی تاریخ"];
    const title = type === "loans" ? "قرض اور وصولی رپورٹ" : type === "cases" ? "فراڈ کیس رپورٹ" : "تاوان رپورٹ";
    const popup = window.open("", "_blank");
    if (!popup) {
      showToast("PDF بنانے کے لیے browser میں pop-up کی اجازت دیں۔");
      return;
    }
    const body = printableRows(type).map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("");
    popup.document.write(`<!doctype html><html lang="ur"><head><meta charset="utf-8"><title>${title}</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#172b27}h1{font-size:20px}p{color:#65736e;font-size:12px}
      table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #ccd5d1;padding:7px;text-align:right;vertical-align:top}
      th{background:#edf3f0}@media print{body{padding:0}}</style></head>
      <body><h1>${title}</h1><p>${new Date().toLocaleDateString("ur-PK")} · ${printableRows(type).length} ریکارڈ</p>
      <table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
      <script>window.addEventListener("load",()=>window.print());</script></body></html>`);
    popup.document.close();
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    const source = text.replace(/^\uFEFF/, "");
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      if (quoted) {
        if (char === '"' && source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"') quoted = true;
      else if (char === ",") {
        row.push(field);
        field = "";
      } else if (char === "\n" || char === "\r") {
        row.push(field);
        if (row.some((cell) => cell.trim())) rows.push(row);
        row = [];
        field = "";
        if (char === "\r" && source[index + 1] === "\n") index += 1;
      } else field += char;
    }
    row.push(field);
    if (row.some((cell) => cell.trim())) rows.push(row);
    if (quoted) throw new Error("CSV میں quotation mark بند نہیں ہے۔");
    if (!rows.length) throw new Error("فائل میں درآمد کے لیے کوئی ریکارڈ نہیں۔");
    const headers = rows[0].map((header) => header.trim());
    if (new Set(headers).size !== headers.length || headers.some((header) => !header)) {
      throw new Error("CSV کے column headers خالی یا دہرائے گئے ہیں۔");
    }
    return rows.slice(1).map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])));
  }

  function worksheetRows(sheet) {
    const range = sheet.usedRange();
    if (!range) return [];
    let containsFormula = false;
    range.forEach((cell) => {
      if (cell.formula()) containsFormula = true;
    });
    if (containsFormula) throw new Error(`${sheet.name()} میں formulas ہٹا کر values import کریں۔`);
    const values = range.value();
    if (!Array.isArray(values) || !values.length) return [];
    const headers = values[0].map((header) => String(header ?? "").trim());
    if (headers.every((header) => !header)) return [];
    if (new Set(headers).size !== headers.length || headers.some((header) => !header)) {
      throw new Error(`${sheet.name()} میں column headers خالی یا دہرائے گئے ہیں۔`);
    }
    return values.slice(1).filter((cells) => cells.some((cell) => String(cell ?? "").trim()))
      .map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])));
  }

  function importText(value) {
    return String(value ?? "").trim();
  }

  function importDate(value, label) {
    if (value === "" || value == null) return "";
    if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
    if (typeof value === "number" && Number.isFinite(value)) {
      return new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10);
    }
    const text = importText(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime())) throw new Error(`${label} کی تاریخ درست نہیں۔`);
    return parsed.toISOString().slice(0, 10);
  }

  function importTimestamp(value, label) {
    if (value === "" || value == null) return "";
    const date = value instanceof Date
      ? value
      : typeof value === "number"
        ? new Date(Date.UTC(1899, 11, 30) + value * 86400000)
        : new Date(importText(value));
    if (!Number.isFinite(date.getTime())) throw new Error(`${label} کی تاریخ/وقت درست نہیں۔`);
    return date.toISOString();
  }

  function importJson(value, fallback, label) {
    if (value == null || value === "") return fallback;
    if (Array.isArray(value) || typeof value === "object") return value;
    try {
      return JSON.parse(String(value));
    } catch {
      throw new Error(`${label} میں JSON درست نہیں۔`);
    }
  }

  function importPayments(value, total, label) {
    const payments = importJson(value, [], `${label} وصولیاں`);
    if (!Array.isArray(payments)) throw new Error(`${label} وصولیاں array ہونی چاہئیں۔`);
    const normalized = payments.map((payment) => {
      const paymentAmount = Number(payment?.amount);
      const date = importDate(payment?.date, `${label} وصولی`);
      if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || !date) {
        throw new Error(`${label} کی ہر وصولی میں درست مثبت رقم اور تاریخ درکار ہے۔`);
      }
      return { id: crypto.randomUUID(), amount: paymentAmount, date, note: importText(payment.note), createdAt: new Date().toISOString() };
    });
    if (normalized.reduce((sum, payment) => sum + payment.amount, 0) > total) {
      throw new Error(`${label} کی وصولیاں کل رقم سے زیادہ ہیں۔`);
    }
    return normalized;
  }

  function normalizeImportRecord(type, row) {
    const sourceId = importText(row.recordId);
    const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceId)
      ? sourceId
      : crypto.randomUUID();
    const createdAtValue = importTimestamp(row.createdAt, "ریکارڈ") || new Date().toISOString();
    const nic = normalizeNic(row.nic);
    if (nic === null) throw new Error("CNIC 13 ہندسوں کا ہونا چاہیے۔");
    if (type === "loans") {
      const name = importText(row.name);
      const principal = Number(row.principal);
      const totalDue = Number(row.totalDue);
      const installment = Number(row.installment);
      const frequency = importText(row.frequency) || "monthly";
      if (!name || name.length > 100 || !Number.isFinite(principal) || principal <= 0
        || !Number.isFinite(totalDue) || totalDue < principal
        || !Number.isFinite(installment) || installment <= 0
        || !["weekly", "biweekly", "monthly"].includes(frequency)) {
        throw new Error("نام، رقم یا قسط کی معلومات درست نہیں۔");
      }
      const dueDate = importDate(row.dueDate, "قرض");
      if (!dueDate) throw new Error("قرض کی اگلی قسط کی تاریخ درکار ہے۔");
      const fields = normalizePersonFields(Object.fromEntries(Object.keys(personFieldLimits).map((key) => [key, importText(row[key])])));
      if (!fields) throw new Error("پتہ یا انتظامی معلومات مقررہ حد سے زیادہ ہیں۔");
      return {
        id: id || crypto.randomUUID(), name, nic, ...fields,
        phone: importText(row.phone), email: importText(row.email), principal, totalDue, installment,
        dueDate, frequency, note: importText(row.note), contactConsent: false, channels: [],
        createdAt: createdAtValue, payments: importPayments(row.paymentsJson, totalDue, "قرض"),
      };
    }
    if (type === "cases") {
      const title = importText(row.title);
      const complainant = importText(row.complainant);
      const description = importText(row.description);
      const category = importText(row.category) || "other";
      const status = importText(row.status) || "new";
      const claimedAmount = Number(row.claimedAmount || 0);
      if (!title || title.length > 120 || !complainant || complainant.length > 100
        || !description || description.length > 1500 || !Object.hasOwn(caseCategories, category)
        || !Object.hasOwn(caseStatuses, status) || !Number.isFinite(claimedAmount) || claimedAmount < 0) {
        throw new Error("کیس کا عنوان، درخواست گزار، تفصیل، قسم، حالت یا رقم درست نہیں۔");
      }
      const fields = normalizePersonFields(Object.fromEntries(Object.keys(personFieldLimits).map((key) => [key, importText(row[key])])));
      if (!fields) throw new Error("پتہ یا انتظامی معلومات مقررہ حد سے زیادہ ہیں۔");
      const details = normalizeCaseDetails({
        legalGuidance: importText(row.legalGuidance),
        shariahGuidance: importText(row.shariahGuidance),
        decidingMufti: importText(row.decidingMufti),
        relatedPeople: importJson(row.relatedPeopleJson, [], "شامل افراد"),
      });
      if (!details) throw new Error("کیس میں شامل افراد یا رہنمائی کی معلومات درست نہیں۔");
      const caseNumber = importText(row.caseNumber) || `CASE-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;
      const history = importJson(row.historyJson, [], "کیس ہسٹری");
      if (!Array.isArray(history)) throw new Error("کیس ہسٹری array ہونی چاہیے۔");
      return {
        id: id || crypto.randomUUID(), caseNumber, title, complainant, nic, ...fields, ...details,
        subject: importText(row.subject), category, claimedAmount,
        incidentDate: importDate(row.incidentDate, "کیس"), status,
        reference: importText(row.reference), description,
        phone: importText(row.phone), email: importText(row.email),
        followUpAt: importTimestamp(row.followUpAt, "Follow-up") || null,
        contactConsent: false, channels: [], createdAt: createdAtValue,
        history: history.map((entry) => ({
          action: importText(entry.action) || "updated",
          at: importTimestamp(entry.at ?? entry.created_at, "کیس ہسٹری") || createdAtValue,
          details: entry.details ?? {},
        })),
      };
    }
    const personName = importText(row.personName);
    const title = importText(row.title);
    const collectionMode = importText(row.collectionMode) || "one_time";
    const totalAmount = Number(row.totalAmount);
    const installmentAmount = Number(row.installmentAmount || totalAmount);
    const frequency = importText(row.frequency) || "monthly";
    if (!personName || personName.length > 100 || !title || title.length > 120
      || !["one_time", "installments"].includes(collectionMode)
      || !Number.isFinite(totalAmount) || totalAmount <= 0
      || !Number.isFinite(installmentAmount) || installmentAmount <= 0 || installmentAmount > totalAmount
      || !["weekly", "biweekly", "monthly"].includes(frequency)) {
      throw new Error("تاوان کا نام، معاہدہ، رقم یا قسط کی معلومات درست نہیں۔");
    }
    const dueDate = importDate(row.dueDate, "تاوان");
    if (collectionMode === "installments" && !dueDate) throw new Error("قسطوں کے تاوان کے لیے اگلی وصولی کی تاریخ درکار ہے۔");
    return {
      id: id || crypto.randomUUID(), personName, nic, title, importCaseNumber: importText(row.caseNumber),
      caseId: null, collectionMode, totalAmount,
      installmentAmount: collectionMode === "one_time" ? totalAmount : installmentAmount,
      dueDate: collectionMode === "one_time" ? null : dueDate,
      frequency, note: importText(row.note), phone: importText(row.phone), email: importText(row.email),
      contactConsent: false, channels: [], createdAt: createdAtValue,
      payments: importPayments(row.paymentsJson, totalAmount, "تاوان"),
    };
  }

  async function readImportFile(file) {
    if (file.name.toLocaleLowerCase().endsWith(".csv")) {
      return { [activeImportType()]: parseCsv(await file.text()) };
    }
    const { default: XlsxPopulate } = await import("xlsx-populate/browser/xlsx-populate.js");
    const workbook = await XlsxPopulate.fromDataAsync(await file.arrayBuffer());
    const rows = {};
    const sheets = workbook.sheets();
    for (const [type, schema] of Object.entries(importSchemas)) {
      const sheet = sheets.find((candidate) => candidate.name() === schema.sheet);
      if (!sheet) continue;
      rows[type] = worksheetRows(sheet);
    }
    if (!Object.keys(rows).length) throw new Error("Excel میں Loans، Cases یا Taawan نام کا worksheet موجود نہیں۔");
    return rows;
  }

  async function persistImported(records) {
    const result = { imported: 0, failed: [] };
    if (!isCloudSession()) {
      const oldLoans = loans;
      const oldCases = cases;
      const oldTaawan = taawanRecords;
      loans = [...loans, ...records.loans];
      cases = [...cases, ...records.cases];
      taawanRecords = [...taawanRecords, ...records.taawan];
      const loansSaved = saveLoans();
      const casesSaved = loansSaved && saveCases();
      const taawanSaved = casesSaved && saveTaawanRecords();
      if (!loansSaved || !casesSaved || !taawanSaved) {
        loans = oldLoans;
        cases = oldCases;
        taawanRecords = oldTaawan;
        saveLoans();
        saveCases();
        saveTaawanRecords();
        throw new Error("براہِ کرم ڈیوائس کی جگہ چیک کریں؛ کوئی درآمدی تبدیلی محفوظ نہیں کی گئی۔");
      }
      result.imported = records.loans.length + records.cases.length + records.taawan.length;
      return result;
    }

    for (const loan of records.loans) {
      const { payments, id, ...record } = loan;
      const { data, error } = await supabase.from("recovery_loans").insert({
        id, borrower_name: record.name, borrower_nic: record.nic, borrower_father_name: record.fatherName,
        borrower_address: record.address, borrower_country: record.country, borrower_province: record.province,
        borrower_division: record.division, borrower_district: record.district, borrower_town: record.town,
        borrower_tehsil: record.tehsil, borrower_union_council: record.unionCouncil,
        borrower_phone: record.phone, borrower_email: record.email, principal: record.principal,
        total_due: record.totalDue, installment_amount: record.installment, due_date: record.dueDate || null,
        installment_frequency: record.frequency, note: record.note, contact_consent_at: null,
        notification_channels: [], created_at: record.createdAt,
      }).select("id").single();
      if (error) {
        result.failed.push(`قرض ${loan.name}: ${error.message}`);
        continue;
      }
      result.imported += 1;
      if (payments.length) {
        const { error: paymentError } = await supabase.from("recovery_loan_payments").insert(payments.map((payment) => ({
          owner_id: session.user.id, loan_id: data.id, amount: payment.amount, paid_at: payment.date, note: payment.note,
        })));
        if (paymentError) {
          result.failed.push(`قرض ${loan.name}: ریکارڈ محفوظ ہوا، مگر وصولی ہسٹری ناکام (${paymentError.message})`);
          continue;
        }
      }
    }
    const resolvedCaseIds = new Map(cases.map((item) => [item.caseNumber, item.id]));
    for (const item of records.cases) {
      const { id, ...record } = item;
      const { data, error } = await supabase.from("recovery_fraud_cases").insert({
        id, case_number: record.caseNumber, title: record.title, complainant_name: record.complainant,
        complainant_nic: record.nic, complainant_father_name: record.fatherName, complainant_address: record.address,
        complainant_country: record.country, complainant_province: record.province, complainant_division: record.division,
        complainant_district: record.district, complainant_town: record.town, complainant_tehsil: record.tehsil,
        complainant_union_council: record.unionCouncil, related_party: record.subject,
        related_people: record.relatedPeople, category: record.category, claimed_amount: record.claimedAmount,
        incident_date: record.incidentDate || null, status: record.status, reference: record.reference,
        description: record.description, legal_guidance: record.legalGuidance, shariah_guidance: record.shariahGuidance,
        deciding_mufti_name: record.decidingMufti, complainant_phone: record.phone, complainant_email: record.email,
        follow_up_at: record.followUpAt, contact_consent_at: null, notification_channels: [], created_at: record.createdAt,
      }).select("id").single();
      if (error) {
        result.failed.push(`کیس ${item.caseNumber}: ${error.message}`);
        continue;
      }
      result.imported += 1;
      resolvedCaseIds.set(item.caseNumber, data.id);
      const history = item.history.filter((entry) => entry.action !== "created");
      if (history.length) {
        const { error: historyError } = await supabase.from("recovery_case_history").insert(history.map((entry) => ({
          owner_id: session.user.id, actor_id: session.user.id, case_id: data.id,
          action: entry.action, details: entry.details ?? {},
          created_at: entry.at ? new Date(entry.at).toISOString() : new Date().toISOString(),
        })));
        if (historyError) {
          result.failed.push(`کیس ${item.caseNumber}: ریکارڈ محفوظ ہوا، مگر ہسٹری ناکام (${historyError.message})`);
          continue;
        }
      }
    }
    for (const record of records.taawan) {
      const { payments, importCaseNumber, id, ...entry } = record;
      const caseId = importCaseNumber ? resolvedCaseIds.get(importCaseNumber) : null;
      if (importCaseNumber && !caseId) {
        result.failed.push(`تاوان ${record.title}: منسلک کیس ${importCaseNumber} نہیں ملا۔`);
        continue;
      }
      const { data, error } = await supabase.from("recovery_taawan").insert({
        id, person_name: entry.personName, person_nic: entry.nic, agreement_title: entry.title,
        case_id: caseId, collection_mode: entry.collectionMode, total_amount: entry.totalAmount,
        installment_amount: entry.installmentAmount, due_date: entry.dueDate,
        installment_frequency: entry.frequency, note: entry.note, person_phone: entry.phone,
        person_email: entry.email, contact_consent_at: null, notification_channels: [], created_at: entry.createdAt,
      }).select("id").single();
      if (error) {
        result.failed.push(`تاوان ${record.title}: ${error.message}`);
        continue;
      }
      result.imported += 1;
      if (payments.length) {
        const { error: paymentError } = await supabase.from("recovery_taawan_payments").insert(payments.map((payment) => ({
          owner_id: session.user.id, taawan_id: data.id, amount: payment.amount, paid_at: payment.date, note: payment.note,
        })));
        if (paymentError) {
          result.failed.push(`تاوان ${record.title}: ریکارڈ محفوظ ہوا، مگر وصولی ہسٹری ناکام (${paymentError.message})`);
          continue;
        }
      }
    }
    if (!await refreshCloudRecords()) {
      result.failed.push("Cloud record import مکمل ہوا مگر فہرست دوبارہ لوڈ نہیں ہوئی؛ صفحہ refresh کریں۔");
    }
    return result;
  }

  async function importOldData(file) {
    const rowsByType = await readImportFile(file);
    const existingIds = {
      loans: new Set(loans.map((item) => item.id)),
      cases: new Set(cases.map((item) => item.id)),
      taawan: new Set(taawanRecords.map((item) => item.id)),
    };
    const existingCaseNumbers = new Set(cases.map((item) => item.caseNumber));
    const imported = { loans: [], cases: [], taawan: [] };
    const failures = [];
    let duplicates = 0;
    for (const [type, rows] of Object.entries(rowsByType)) {
      for (let index = 0; index < rows.length; index += 1) {
        try {
          const record = normalizeImportRecord(type, rows[index]);
          if (existingIds[type].has(record.id)) {
            duplicates += 1;
            continue;
          }
          if (type === "cases" && existingCaseNumbers.has(record.caseNumber)) {
            duplicates += 1;
            continue;
          }
          existingIds[type].add(record.id);
          if (type === "cases") existingCaseNumbers.add(record.caseNumber);
          imported[type].push(record);
        } catch (error) {
          failures.push(`${importSchemas[type].sheet} row ${index + 2}: ${error.message}`);
        }
      }
    }
    const availableCases = new Map(cases.map((item) => [item.caseNumber, item.id]));
    imported.cases.forEach((item) => availableCases.set(item.caseNumber, item.id));
    imported.taawan = imported.taawan.filter((record, index) => {
      if (!record.importCaseNumber) return true;
      if (availableCases.has(record.importCaseNumber)) return true;
      failures.push(`Taawan row ${index + 2}: linked case ${record.importCaseNumber} was not found.`);
      return false;
    });
    imported.taawan.forEach((record) => {
      record.caseId = record.importCaseNumber ? availableCases.get(record.importCaseNumber) : null;
      delete record.importCaseNumber;
    });
    const total = imported.loans.length + imported.cases.length + imported.taawan.length;
    if (!total && !duplicates) {
      const detail = failures.slice(0, 5).join("\n");
      throw new Error(detail ? `کوئی درست ریکارڈ نہیں ملا:\n${detail}` : "فائل میں درآمد کے لیے کوئی ریکارڈ نہیں۔");
    }
    const preview = `درآمد کے لیے ${total} نئے ریکارڈ ملے؛ ${duplicates} پہلے سے موجود ریکارڈ چھوڑے جائیں گے۔\n${failures.length} row غلطیوں کی وجہ سے چھوڑیں گے۔\n\nدرآمد صرف نئے ریکارڈ شامل کرے گی؛ موجودہ ریکارڈ تبدیل نہیں ہوں گے۔ Notification رضامندی درآمد نہیں ہوگی تاکہ کوئی پیغام خودکار طور پر نہ بھیجا جائے۔\n\n${failures.slice(0, 5).join("\n")}`;
    if (!window.confirm(preview)) return;
    const result = await persistImported(imported);
    render();
    const message = `${result.imported} ریکارڈ درآمد ہوئے؛ ${duplicates} duplicate چھوڑے؛ ${failures.length + result.failed.length} ناکام۔`;
    showToast(message);
    if (failures.length || result.failed.length) {
      window.alert(`${message}\n\n${[...failures, ...result.failed].slice(0, 20).join("\n")}`);
    }
  }

  $("#export-report-excel").addEventListener("click", async () => {
    try {
      await downloadWorkbook(activeImportType(), { loans, cases, taawan: taawanRecords });
    } catch (error) {
      console.error("Could not export Recovery Excel report", error);
      showToast("Excel رپورٹ نہیں بن سکی۔");
    }
  });
  $("#export-report-pdf").addEventListener("click", printReport);
  $("#download-import-workbook").addEventListener("click", async () => {
    try {
      await downloadWorkbook(null, null, true);
    } catch (error) {
      console.error("Could not create Recovery import workbook template", error);
      showToast("Excel ٹیمپلیٹ نہیں بن سکا۔");
    }
  });
  $("#download-import-csv").addEventListener("click", () => downloadCsvTemplate(activeImportType()));
  $("#import-old-data").addEventListener("click", () => $("#import-old-file").click());
  $("#import-old-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      await importOldData(file);
    } catch (error) {
      console.error("Could not import Recovery records", error);
      window.alert(error.message || "درآمد کی فائل پڑھنے میں مسئلہ ہوا۔");
    }
  });

  $("#export-button").addEventListener("click", () => {
    const backup = { format: "recovery-manager", version: 3, exportedAt: new Date().toISOString(), loans, cases, taawan: taawanRecords };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `recovery-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast("بیک اپ فائل ڈاؤن لوڈ ہو گئی۔");
  });

  $("#restore-button").addEventListener("click", () => $("#restore-file").click());
  $("#restore-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const incoming = Array.isArray(backup) ? backup : backup.loans;
      const incomingCases = Array.isArray(backup) ? [] : backup.cases ?? [];
      const incomingTaawan = Array.isArray(backup) ? [] : backup.taawan ?? [];
      if (!Array.isArray(incoming) || !incoming.every((loan) => loan && typeof loan.id === "string"
        && typeof loan.name === "string" && Number.isFinite(loan.totalDue) && Array.isArray(loan.payments)
        && normalizeNic(loan.nic) !== null
        && normalizePersonFields(loan) !== null
        && loan.payments.every((payment) => Number.isFinite(payment.amount) && payment.amount > 0))
        || !Array.isArray(incomingCases) || !incomingCases.every((item) => item && typeof item.id === "string"
          && typeof item.title === "string" && typeof item.complainant === "string"
          && normalizeNic(item.nic) !== null
          && normalizePersonFields(item) !== null
          && normalizeCaseDetails(item) !== null
          && Number.isFinite(item.claimedAmount) && item.claimedAmount >= 0
          && Object.hasOwn(caseStatuses, item.status) && Object.hasOwn(caseCategories, item.category))
        || !Array.isArray(incomingTaawan) || !incomingTaawan.every((record) => record
          && typeof record.id === "string" && typeof record.personName === "string"
          && record.personName.trim().length > 0 && record.personName.length <= 100
          && normalizeNic(record.nic) !== null
          && typeof record.title === "string" && record.title.trim().length > 0 && record.title.length <= 120
          && ["one_time", "installments"].includes(record.collectionMode)
          && Number.isFinite(record.totalAmount) && record.totalAmount > 0
          && Number.isFinite(record.installmentAmount) && record.installmentAmount > 0
          && record.installmentAmount <= record.totalAmount
          && (!record.caseId || incomingCases.some((item) => item.id === record.caseId))
          && ["weekly", "biweekly", "monthly"].includes(record.frequency)
          && Array.isArray(record.payments)
          && record.payments.every((payment) => Number.isFinite(payment.amount) && payment.amount > 0)
          && record.payments.reduce((sum, payment) => sum + payment.amount, 0) <= record.totalAmount)) {
        throw new Error("Invalid recovery backup");
      }
      incoming.forEach((loan) => {
        loan.nic = normalizeNic(loan.nic);
        Object.assign(loan, normalizePersonFields(loan));
      });
      incomingCases.forEach((item) => {
        item.nic = normalizeNic(item.nic);
        Object.assign(item, normalizePersonFields(item));
        Object.assign(item, normalizeCaseDetails(item));
      });
      incomingTaawan.forEach((record) => {
        record.nic = normalizeNic(record.nic);
        record.caseId ||= null;
        if (record.collectionMode === "one_time") {
          record.installmentAmount = record.totalAmount;
          record.dueDate = null;
        }
      });
      if (!window.confirm(`موجودہ ${loans.length} قرض، ${cases.length} کیس اور ${taawanRecords.length} تاوان ریکارڈ بدل کر بیک اپ کے ${incoming.length} قرض، ${incomingCases.length} کیس اور ${incomingTaawan.length} تاوان ریکارڈ بحال کریں؟`)) return;
      if (isCloudSession()) {
        const { error } = await supabase.rpc("restore_recovery_backup", {
          p_loans: incoming,
          p_cases: incomingCases,
          p_taawan: incomingTaawan,
        });
        if (error) {
          console.error("Could not restore Recovery cloud backup", error);
          showToast("Cloud بیک اپ بحال نہیں ہو سکا۔ فائل اور database migration چیک کریں۔");
          return;
        }
        if (!await refreshCloudRecords()) return;
        showToast("Cloud بیک اپ بحال ہو گیا۔");
        return;
      }
      const oldLoans = loans;
      const oldCases = cases;
      const oldTaawanRecords = taawanRecords;
      loans = incoming;
      cases = incomingCases;
      taawanRecords = incomingTaawan;
      const loansSaved = saveLoans();
      const casesSaved = loansSaved && saveCases();
      const taawanSaved = casesSaved && saveTaawanRecords();
      if (loansSaved && casesSaved && taawanSaved) {
        render();
        showToast("بیک اپ ریکارڈ بحال ہو گئے۔");
      } else {
        loans = oldLoans;
        cases = oldCases;
        taawanRecords = oldTaawanRecords;
        if (loansSaved) saveLoans();
        if (casesSaved) saveCases();
        saveTaawanRecords();
      }
    } catch (error) {
      console.error("Could not restore recovery backup", error);
      showToast("بیک اپ فائل درست نہیں یا اسے پڑھا نہیں جا سکا۔");
    }
  });

  void initializeApp();
})();
