function initEmployeeView() {
  $('btn-lookup-employee').addEventListener('click', handleEmployeeLookup);
  $('input-employee-id').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') handleEmployeeLookup();
  });
  $('link-logout').addEventListener('click', function (e) {
    e.preventDefault();
    currentEmployee = null;
    sessionStorage.removeItem(SESSION_KEY_EMPLOYEE);
    $('input-employee-id').value = '';
    switchTopView('view-login');
  });

  $('tab-new-request').addEventListener('click', function () { setEmployeeTab('new-request'); });
  $('tab-my-requests').addEventListener('click', function () { setEmployeeTab('my-requests'); });

  $('btn-add-line').addEventListener('click', function () { addLineItemRow(); });
  $('btn-submit-request').addEventListener('click', handleSubmitRequest);
  wireOutboxView_();
}

function handleEmployeeLookup() {
  var errorEl = $('login-error');
  clearMessage(errorEl);
  var employeeId = $('input-employee-id').value.trim();
  if (!employeeId) {
    setMessage(errorEl, 'Please enter your Biometric ID no.', true);
    return;
  }

  $('btn-lookup-employee').disabled = true;
  lookupEmployeeFromCsv_(employeeId)
    .then(function (result) {
      $('btn-lookup-employee').disabled = false;
      if (!result.found) {
        setMessage(errorEl, result.error, true);
        return;
      }
      completeEmployeeLogin_(result.employee);
    })
    .catch(function (err) {
      $('btn-lookup-employee').disabled = false;
      setMessage(errorEl, 'Lookup failed: ' + err.message, true);
    });
}

function completeEmployeeLogin_(employee) {
  currentEmployee = employee;
  sessionStorage.setItem(SESSION_KEY_EMPLOYEE, JSON.stringify(employee));
  $('employee-display-name').textContent = currentEmployee.Name;
  $('employee-display-id').textContent = ' (' + currentEmployee.EmployeeID + ')';
  switchTopView('view-employee-main');
  setEmployeeTab('new-request');
  resetLineItems();
  applyEmployeeCategory_();
}

// Restores a previously logged-in employee from sessionStorage (e.g. after a
// page refresh) so the login screen isn't forced every reload. Returns true
// if a session was found and restored, false otherwise.
function restoreEmployeeSession_() {
  var saved = sessionStorage.getItem(SESSION_KEY_EMPLOYEE);
  if (!saved) return false;
  try {
    completeEmployeeLogin_(JSON.parse(saved));
    return true;
  } catch (e) {
    sessionStorage.removeItem(SESSION_KEY_EMPLOYEE);
    return false;
  }
}

// ---- Mother Branch / employee category (Area Head, Technical, Audit, or
// plain Staff) — a UX mirror of the same resolution RequestService.gs does
// authoritatively at approval time. Only Area Head/Technical/Audit may use
// the Meal Allowance utility; the server independently re-verifies who can
// approve regardless of what this shows, so a fetch failure here degrades to
// "hide the Utilities tab" (fail closed) rather than blocking anything else.

// STORE_DIR_COL_* constants, loadStoreDirectory_, isTechnicalDepartment_/
// isAuditDepartment_, and resolveEmployeeCategory_ moved to common.js so
// admin.js can also use them (Pending-queue routing scope) — see common.js.

// The store-directory sheet (STORE_DIRECTORY_CSV_URL, used by
// resolveEmployeeCategory_ above) and the store-coordinates sheet
// (STORE_COORDINATES_CSV_URL, used by the Meal Allowance utility) are two
// independently-maintained published sheets that can disagree on which
// store is a Tech/Area Head's actual home branch — confirmed via real data
// (BIO 373 shown as Area Head of "Harbor Point" in the directory sheet, but
// the coordinates sheet marks their SM Tarlac row with the literal text
// "MOTHER BRANCH", meaning Harbor Point is just a store they cover, not
// home). The coordinates sheet's literal marker is authoritative for this
// display since it's the same one the Meal Allowance amount logic already
// treats as authoritative (see meal-allowance.js's maResolveRegularAllowance_).
function resolveMotherBranchFromCoordinates_(rows, employeeId) {
  var id = String(employeeId || '').trim().toLowerCase();
  var match = rows.filter(function (r) {
    var techBioId = String(r['BIO ID'] || '').trim().toLowerCase();
    var areaHeadBioId = String(r['BIO'] || '').trim().toLowerCase();
    if (techBioId && id === techBioId && /mother\s*branch/i.test(r['Meal Allowance'] || '')) return true;
    if (areaHeadBioId && id === areaHeadBioId && /mother\s*branch/i.test(r['Meal Alowance'] || '')) return true;
    return false;
  })[0];
  return match ? match['Store'] : null;
}

function loadStoreCoordinatesForMotherBranch_() {
  return fetch(STORE_COORDINATES_CSV_URL)
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    })
    .then(function (text) { return parseStoreCoordinatesCsv_(text); })
    .catch(function () { return null; }); // non-fatal — falls back to the directory sheet's store below
}

function applyEmployeeCategory_() {
  hideEl($('tab-utilities')); // fail closed until resolved

  Promise.all([loadStoreDirectory_(), loadStoreCoordinatesForMotherBranch_()])
    .then(function (results) {
      var rows = results[0];
      var coordinateRows = results[1];
      var result = resolveEmployeeCategory_(rows, currentEmployee.EmployeeID, currentEmployee.Department);
      var markedMotherBranch = coordinateRows
        ? resolveMotherBranchFromCoordinates_(coordinateRows, currentEmployee.EmployeeID)
        : null;
      var motherBranch = markedMotherBranch || result.store || currentEmployee.BaseLocation || '';
      $('employee-mother-branch').textContent = motherBranch ? 'Mother Branch: ' + motherBranch : '';

      if (result.category === 'AreaHead' || result.category === 'Technical' ||
          result.category === 'Audit' || result.category === 'HeadOffice') {
        showEl($('tab-utilities'));
      }

      populateLocationSuggestions_(rows);
    })
    .catch(function () {
      // Directory unreachable — Mother Branch just stays blank, the
      // Utilities tab stays hidden (fail closed, see comment above), and
      // Base Location simply has no suggestions this session.
      $('employee-mother-branch').textContent = currentEmployee.BaseLocation
        ? 'Mother Branch: ' + currentEmployee.BaseLocation
        : '';
    });
}

// Every unique store name from the directory — used to power each line
// item's custom Base Location suggestion dropdown (wireLocationAutocomplete_
// below). A plain array cached once per login rather than re-derived per
// row; native <datalist> was tried first but renders inconsistently/oddly
// across browsers, so this is a small hand-rolled suggestion list styled to
// match the rest of the app instead.
var locationSuggestionNames = [];

function populateLocationSuggestions_(rows) {
  var seen = {};
  locationSuggestionNames = [];
  rows.forEach(function (r) {
    var store = String(r[STORE_DIR_COL_STORE] || '').trim();
    if (store && !seen[store]) {
      seen[store] = true;
      locationSuggestionNames.push(store);
    }
  });
}

var LOCATION_SUGGESTION_MAX = 8;

// Wires one line item's Base Location input to its own suggestion <ul>
// (both live inside the same cloned row — see addLineItemRow). Suggestions
// only appear once the user has typed something (an empty query showing all
// ~100+ stores would be overwhelming), capped to LOCATION_SUGGESTION_MAX,
// and filtered by simple case-insensitive substring match.
function wireLocationAutocomplete_(input, list) {
  function renderSuggestions() {
    var query = input.value.trim().toLowerCase();
    if (!query) {
      hideEl(list);
      list.innerHTML = '';
      return;
    }

    var matches = locationSuggestionNames.filter(function (name) {
      return name.toLowerCase().indexOf(query) !== -1;
    }).slice(0, LOCATION_SUGGESTION_MAX);

    if (!matches.length) {
      hideEl(list);
      list.innerHTML = '';
      return;
    }

    list.innerHTML = matches.map(function (name) {
      return '<li>' + escapeHtml_(name) + '</li>';
    }).join('');
    showEl(list);
  }

  input.addEventListener('input', renderSuggestions);
  input.addEventListener('focus', renderSuggestions);
  input.addEventListener('blur', function () { hideEl(list); });

  // mousedown (not click) fires before the input's blur, so the selection
  // registers before the list gets hidden; preventDefault keeps focus on
  // the input instead of letting it flicker away to the <li>.
  list.addEventListener('mousedown', function (e) {
    var li = e.target.closest('li');
    if (!li) return;
    e.preventDefault();
    input.value = li.textContent;
    hideEl(list);
    list.innerHTML = '';
  });
}

function setEmployeeTab(tab) {
  $('tab-new-request').classList.toggle('active', tab === 'new-request');
  $('tab-new-request').setAttribute('aria-selected', String(tab === 'new-request'));
  $('tab-my-requests').classList.toggle('active', tab === 'my-requests');
  $('tab-my-requests').setAttribute('aria-selected', String(tab === 'my-requests'));
  $('tab-utilities').classList.toggle('active', tab === 'utilities');
  $('tab-utilities').setAttribute('aria-selected', String(tab === 'utilities'));

  $('view-new-request').classList.toggle('hidden', tab !== 'new-request');
  $('view-my-requests').classList.toggle('hidden', tab !== 'my-requests');
  $('view-utilities').classList.toggle('hidden', tab !== 'utilities');

  if (tab === 'my-requests') loadMyRequests();
  if (tab === 'new-request') { applySubmissionWindowState_(); applyDateRangeExemption_(); }
}

// Requests are only accepted Saturday through Wednesday (payroll processes
// Thu/Fri for Friday disbursement, then the window simply reopens the
// following Saturday) — mirrors Validation.gs's submissionWindowError_,
// which stays authoritative. UX-only: checked once per New Request tab
// view, not on a live clock tick.
function computeNextSubmissionOpenSaturday_() {
  var today = new Date();
  var mondayIndex = (today.getDay() + 6) % 7; // Mon=0 ... Sun=6
  var daysUntilSaturday = 5 - mondayIndex; // Sat=5 in Monday-indexed week
  if (daysUntilSaturday < 0) daysUntilSaturday += 7;
  var d = new Date(today);
  d.setDate(d.getDate() + daysUntilSaturday);
  return d;
}

function computeThisWeekCreditingFriday_() {
  var today = new Date();
  var mondayIndex = (today.getDay() + 6) % 7; // Mon=0 ... Sun=6
  var daysUntilFriday = 4 - mondayIndex; // Fri=4 in Monday-indexed week
  if (daysUntilFriday < 0) daysUntilFriday += 7;
  var d = new Date(today);
  d.setDate(d.getDate() + daysUntilFriday);
  return d;
}

function isSubmissionWindowOpen_() {
  var day = new Date().getDay(); // Sun=0 ... Sat=6
  return day !== 4 && day !== 5; // closed Thu/Fri
}

// A Verifier can grant this employee a 1-hour emergency exemption
// (see admin.js's Submission Exemption tab / ExemptionService.gs) that
// bypasses the Thu/Fri block for them specifically. This is only ever
// consulted when the day check already says the window is closed — no
// server round-trip on a normal Sat–Wed view. Fails CLOSED on any error
// (unlike this app's fail-open routing fallback elsewhere, which is a UX
// convenience, not an authorization gate) — Validation.gs stays the real
// authority either way, so a false negative here only costs a rejected
// submit, never a security hole.
function checkExemptionActive_() {
  return runServer('checkMySubmissionExemption', currentEmployee.EmployeeID)
    .then(function (result) { return !!result.exempt; })
    .catch(function () { return false; });
}

// Resolves true when the employee may submit right now — either the window
// is naturally open, or (Thu/Fri only) they currently hold an active
// emergency exemption.
function isSubmissionAllowed_() {
  if (isSubmissionWindowOpen_()) return Promise.resolve(true);
  return checkExemptionActive_();
}

function applySubmissionWindowState_() {
  var banner = $('submission-window-banner');
  var submitBtn = $('btn-submit-request');
  if (isSubmissionWindowOpen_()) {
    hideEl(banner);
    submitBtn.disabled = false;
    return;
  }
  submitBtn.disabled = true; // default to closed while the exemption check is in flight
  var closedMessage = 'Submissions are closed on Thursdays and Fridays for processing. Reopens Saturday, ' +
    formatDateDisplay(computeNextSubmissionOpenSaturday_()) + '. This week\'s disbursement is Friday, ' +
    formatDateDisplay(computeThisWeekCreditingFriday_()) + '.';
  runServer('checkMySubmissionExemption', currentEmployee.EmployeeID)
    .then(function (result) {
      if (!result.exempt) {
        setMessage(banner, closedMessage, true);
        submitBtn.disabled = true;
        return;
      }
      setMessage(banner, 'Submission exemption active — you may submit until ' +
        formatTimeDisplay(result.expiresAt) + '.', false);
      submitBtn.disabled = false;
    })
    .catch(function () {
      // Fail closed: an exemption-check failure should not be mistaken for
      // an active exemption.
      setMessage(banner, closedMessage, true);
      submitBtn.disabled = true;
    });
}

// ---- New request line items ----

var lineItemCounter = 0;

// Extra months of back-dating a Verifier-granted exemption currently allows
// this employee (0 = normal 1-month rule). UX mirror only — Validation.gs
// re-checks on every submit. Fails closed to 0 on any error.
var extraMonthsAllowed_ = 0;

function earliestAllowedDate_() {
  var d = new Date();
  d.setMonth(d.getMonth() - (1 + extraMonthsAllowed_));
  return d;
}

function applyDateRangeExemption_() {
  runServer('checkMySubmissionExemption', currentEmployee.EmployeeID)
    .then(function (result) { return (result && result.exempt && Number(result.extraMonths)) || 0; })
    .catch(function () { return 0; })
    .then(function (months) {
      extraMonthsAllowed_ = months;
      var min = formatDateForInput_(earliestAllowedDate_());
      document.querySelectorAll('.li-date, .li-cutoffEndDate').forEach(function (el) { el.min = min; });
      var note = $('date-exemption-note');
      if (note) {
        if (months) {
          setMessage(note, 'Exemption active — you may file expenses dated up to ' + (1 + months) + ' months back.', false);
        } else {
          hideEl(note);
        }
      }
    });
}

function resetLineItems() {
  $('line-items-container').innerHTML = '';
  lineItemCounter = 0;
  updateRunningTotal();
  clearMessage($('submit-error'));
  clearMessage($('submit-success'));
}

// Fields whose input+label pair need a unique id/for per cloned row (template markup is static and repeats).
var LINE_ITEM_FIELDS = ['date', 'category', 'location', 'amount', 'description', 'file', 'cutoffEndDate'];

var RECEIPT_LABEL_DEFAULT = 'Receipt (Photo, required, max 5MB)';
var RECEIPT_LABEL_TIMESHEET = 'Timesheet Photo (required, max 5MB)';

// Toggles a line-item row's fields between the normal expense layout and the
// Timesheet layout (no Amount/Location/Description, a Cut-off End Date
// instead of relying on the single Date field for the whole period).
function applyCategoryLayout_(row) {
  var isTimesheet = row.querySelector('.li-category').value === 'Timesheet';

  var locationField = row.querySelector('.li-location-field');
  var amountField = row.querySelector('.li-amount-field');
  var descriptionField = row.querySelector('.li-description-field');
  var cutoffField = row.querySelector('.li-cutoff-end-field');
  var fileLabel = row.querySelector('.li-file-label');
  var amountInput = row.querySelector('.li-amount');

  locationField.classList.toggle('hidden', isTimesheet);
  amountField.classList.toggle('hidden', isTimesheet);
  descriptionField.classList.toggle('hidden', isTimesheet);
  cutoffField.classList.toggle('hidden', !isTimesheet);

  fileLabel.textContent = isTimesheet ? RECEIPT_LABEL_TIMESHEET : RECEIPT_LABEL_DEFAULT;

  if (isTimesheet) {
    amountInput.value = '0';
    amountInput.readOnly = true;
  } else {
    amountInput.readOnly = false;
    // Deliberately don't clear location/amount/description on switch-back —
    // they're re-required by validation regardless, so preserving whatever
    // was typed before flipping to Timesheet and back is less surprising
    // than silently wiping it.
  }

  updateRunningTotal();
}

// Formats a Date as YYYY-MM-DD in local time (toISOString() would shift by timezone offset).
function formatDateForInput_(date) {
  var y = date.getFullYear();
  var m = String(date.getMonth() + 1).padStart(2, '0');
  var d = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function addLineItemRow() {
  lineItemCounter++;
  var rowId = 'li' + lineItemCounter;

  var template = $('line-item-template');
  var clone = document.importNode(template.content, true);

  LINE_ITEM_FIELDS.forEach(function (field) {
    var input = clone.querySelector('.li-' + field);
    var label = clone.querySelector('.li-' + field + '-label');
    var fieldId = rowId + '-' + field;
    input.id = fieldId;
    label.setAttribute('for', fieldId);
  });

  ['date', 'category', 'location', 'amount', 'description', 'file', 'cutoffEndDate'].forEach(function (field) {
    var requiredInput = clone.querySelector('.li-' + field);
    var clearEvent = (field === 'category' || field === 'file') ? 'change' : 'input';
    requiredInput.addEventListener(clearEvent, function () {
      requiredInput.classList.remove('input-error');
    });
  });

  if (currentEmployee && currentEmployee.BaseLocation) {
    clone.querySelector('.li-location').value = currentEmployee.BaseLocation;
  }

  var dateInput = clone.querySelector('.li-date');
  var today = new Date();
  dateInput.max = formatDateForInput_(today);
  dateInput.min = formatDateForInput_(earliestAllowedDate_());
  clone.querySelector('.li-cutoffEndDate').max = dateInput.max;
  clone.querySelector('.li-cutoffEndDate').min = dateInput.min;

  clone.querySelector('.li-amount').addEventListener('input', updateRunningTotal);
  clone.querySelector('.line-item-remove').addEventListener('click', function (e) {
    var row = e.target.closest('.line-item-row');
    row.remove();
    updateRunningTotal();
  });

  clone.querySelector('.li-category').addEventListener('change', function (e) {
    applyCategoryLayout_(e.target.closest('.line-item-row'));
  });

  wireLocationAutocomplete_(clone.querySelector('.li-location'), clone.querySelector('.li-location-suggestions'));

  var rowEl = clone.querySelector('.line-item-row');
  $('line-items-container').appendChild(clone);
  applyCategoryLayout_(rowEl);
}

function updateRunningTotal() {
  var total = 0;
  document.querySelectorAll('.li-amount').forEach(function (input) {
    total += Number(input.value) || 0;
  });
  $('running-total').textContent = formatCurrency(total);
}

// Gathers the form into { lines, photos } for the outbox: lines carry no file data (a photo is referenced by
// its line index), and every selected photo is compressed here (compressImageForUpload_) so what is saved
// locally and later uploaded is already small. The upload itself happens in the background (outbox.js).
function prepareSubmission_() {
  var rows = document.querySelectorAll('#line-items-container .line-item-row');
  var lines = [];
  var photos = [];
  var compressPromises = [];

  rows.forEach(function (row, index) {
    var category = row.querySelector('.li-category').value;
    var isTimesheet = category === 'Timesheet';

    var line = {
      date: row.querySelector('.li-date').value,
      category: category,
      baseLocation: isTimesheet ? '' : row.querySelector('.li-location').value.trim(),
      amount: isTimesheet ? 0 : Number(row.querySelector('.li-amount').value),
      description: isTimesheet ? '' : row.querySelector('.li-description').value.trim(),
      cutoffEndDate: isTimesheet ? row.querySelector('.li-cutoffEndDate').value : '',
      receiptUrl: row.dataset.receiptUrl || '',
      gpsMapLink: row.dataset.gpsMapLink || ''
    };
    lines.push(line);

    if (!line.receiptUrl) {
      var fileInput = row.querySelector('.li-file');
      if (fileInput && fileInput.files && fileInput.files[0]) {
        var file = fileInput.files[0];
        if (file.size > 5 * 1024 * 1024) {
          throw new Error('Receipt file "' + file.name + '" exceeds 5MB.');
        }
        compressPromises.push(
          compressImageForUpload_(file).then(function (compressed) {
            photos.push({ lineIndex: index, file: compressed });
          })
        );
      }
    }
  });

  return Promise.all(compressPromises).then(function () {
    photos.sort(function (a, b) { return a.lineIndex - b.lineIndex; });
    return { lines: lines, photos: photos };
  });
}

// Re-encodes a receipt photo down toward ~1MB before it's uploaded to Drive,
// while keeping resolution high enough that receipt text/numbers stay
// legible: caps the longer dimension at 2500px (generous — rarely the
// limiting factor for a phone photo) and steps JPEG quality down from 0.9 in
// 0.1 increments until the result is under the target or quality hits a 0.5
// floor (stops there even if still slightly over, rather than degrading
// legibility further — Validation.gs's server-side ceiling has headroom for
// that edge case). Already-small files are returned unchanged.
var RECEIPT_COMPRESS_TARGET_BYTES = 1 * 1024 * 1024;
var RECEIPT_COMPRESS_MAX_DIMENSION = 2500;
var RECEIPT_COMPRESS_MIN_QUALITY = 0.5;

function compressImageForUpload_(file) {
  if (file.size <= RECEIPT_COMPRESS_TARGET_BYTES) return Promise.resolve(file);

  return new Promise(function (resolve, reject) {
    var objectUrl = URL.createObjectURL(file);
    var img = new Image();

    img.onload = function () {
      URL.revokeObjectURL(objectUrl);

      var scale = Math.min(1, RECEIPT_COMPRESS_MAX_DIMENSION / Math.max(img.width, img.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

      var baseName = file.name.replace(/\.\w+$/, '') || 'receipt';

      function tryQuality(quality) {
        canvas.toBlob(function (blob) {
          if (!blob) {
            reject(new Error('Could not compress "' + file.name + '".'));
            return;
          }
          if (blob.size <= RECEIPT_COMPRESS_TARGET_BYTES || quality <= RECEIPT_COMPRESS_MIN_QUALITY) {
            resolve(new File([blob], baseName + '.jpg', { type: 'image/jpeg' }));
          } else {
            tryQuality(quality - 0.1);
          }
        }, 'image/jpeg', quality);
      }

      tryQuality(0.9);
    };
    img.onerror = function () {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read "' + file.name + '" for compression.'));
    };
    img.src = objectUrl;
  });
}

// Highlights any required line-item field left blank (or, for Amount, not a
// positive number) and returns false if anything is invalid. Runs only on
// Submit click, not real-time.
function validateRequiredLineFields_() {
  var rows = document.querySelectorAll('#line-items-container .line-item-row');
  var requiredFields = ['date', 'category', 'location', 'amount', 'description'];
  var allValid = true;
  var firstInvalid = null;

  rows.forEach(function (row) {
    var isTimesheet = row.querySelector('.li-category').value === 'Timesheet';

    requiredFields.forEach(function (field) {
      var input = row.querySelector('.li-' + field);

      if (isTimesheet && (field === 'location' || field === 'amount' || field === 'description')) {
        input.classList.remove('input-error');
        return;
      }

      var isEmpty = (field === 'amount')
        ? !(Number(input.value) > 0)
        : !input.value.trim();

      if (isEmpty) {
        input.classList.add('input-error');
        allValid = false;
        if (!firstInvalid) firstInvalid = input;
      } else {
        input.classList.remove('input-error');
      }
    });

    if (isTimesheet) {
      var cutoffInput = row.querySelector('.li-cutoffEndDate');
      if (!cutoffInput.value.trim()) {
        cutoffInput.classList.add('input-error');
        allValid = false;
        if (!firstInvalid) firstInvalid = cutoffInput;
      } else {
        cutoffInput.classList.remove('input-error');
      }
    }

    // Meal Allowance hand-off rows already carry a receiptUrl (their file
    // input is replaced entirely — see maLockRowAsMealAllowance_ in
    // meal-allowance.js) and are always valid without a manually-picked file.
    if (!row.dataset.receiptUrl) {
      var fileInput = row.querySelector('.li-file');
      if (fileInput) {
        var hasFile = fileInput.files && fileInput.files[0];
        if (!hasFile) {
          fileInput.classList.add('input-error');
          allValid = false;
          if (!firstInvalid) firstInvalid = fileInput;
        } else {
          fileInput.classList.remove('input-error');
        }
      }
    }
  });

  if (firstInvalid) firstInvalid.focus();
  return allValid;
}

function handleSubmitRequest() {
  var errorEl = $('submit-error');
  var successEl = $('submit-success');
  clearMessage(errorEl);
  clearMessage(successEl);

  // Async, since a closed window might still be allowed via a Verifier-
  // granted emergency exemption (checkMySubmissionExemption) — the actual
  // click-triggered submit, not just the tab-view banner, so this is the
  // guard that actually matters: a stale/bypassed banner state can't let a
  // non-exempted employee's click through, since it re-checks here too.
  // Validation.gs remains the authoritative check regardless of this result.
  isSubmissionAllowed_().then(function (allowed) {
    if (!allowed) {
      applySubmissionWindowState_(); applyDateRangeExemption_();
      setMessage(errorEl, 'Submissions are closed today. See the notice above.', true);
      return;
    }
    proceedWithSubmit_(errorEl, successEl);
  });
}

function proceedWithSubmit_(errorEl, successEl) {
  if (!document.querySelectorAll('#line-items-container .line-item-row').length) {
    setMessage(errorEl, 'Add at least one line item.', true);
    return;
  }

  if (!validateRequiredLineFields_()) {
    setMessage(errorEl, 'Please fill in all required fields.', true);
    return;
  }

  var submitBtn = $('btn-submit-request');
  var submitLabel = $('submit-btn-label');
  submitBtn.disabled = true;
  submitLabel.innerHTML = '<span class="spinner" aria-hidden="true"></span> Preparing...';

  function resetSubmitButton() {
    submitBtn.disabled = false;
    submitLabel.textContent = 'Submit Request';
  }

  // Compress the photos, save everything to the local outbox, and hand over to the background sender
  // (outbox.js). From the employee's point of view the request is submitted as soon as it is safely saved:
  // the uploads and the server write continue in the background and survive a refresh or dropped signal.
  // The server stays authoritative — it re-validates everything (including the Thu/Fri window) when the
  // request actually arrives, and a rejection shows up on the request's card with Retry/Discard.
  Promise.resolve()
    .then(prepareSubmission_)
    .then(function (prepared) {
      outboxNotice_ = '';
      return outboxEnqueue_(currentEmployee, prepared.lines, prepared.photos);
    })
    .then(function () {
      resetSubmitButton();
      setMessage(successEl, 'Request submitted — it is being sent in the background.', false);
      resetLineItems();
      setEmployeeTab('my-requests');
    })
    .catch(function (err) {
      resetSubmitButton();
      setMessage(errorEl, err.message, true);
    });
}

// ---- Outbox display (requests saved locally and still being sent — see outbox.js) ----

var outboxNotice_ = ''; // "Request REQ#... submitted" confirmation, shown above the pending cards

function outboxStatusHtml_(item) {
  var p = outboxProgress_(item);
  if (item.state === 'failed') {
    return '<span class="outbox-state outbox-state-failed">Not sent: ' + escapeHtml_(item.error || 'unknown error') + '</span>' +
      '<span class="outbox-actions">' +
      '<button type="button" class="btn-link" data-outbox-action="retry" data-id="' + escapeHtml_(item.id) + '">Retry</button>' +
      '<button type="button" class="btn-link" data-outbox-action="discard" data-id="' + escapeHtml_(item.id) + '">Discard</button>' +
      '</span>';
  }
  if (item.state === 'retrying') {
    return '<span class="outbox-state"><span class="spinner" aria-hidden="true"></span> Waiting to retry — ' +
      escapeHtml_(item.error || 'connection problem') + '</span>';
  }
  var photoText = p.total ? ' — photos ' + p.done + ' / ' + p.total : '';
  return '<span class="outbox-state"><span class="spinner" aria-hidden="true"></span> Sending' + photoText + '...</span>';
}

function renderOutbox_() {
  var container = $('outbox-container');
  if (!container) return;

  // Confirmations for requests that just finished (drained once; they are now in the real list too).
  var finished = outboxCompleted_.splice(0).filter(function (c) {
    return currentEmployee && String(c.employeeId) === String(currentEmployee.EmployeeID);
  });
  if (finished.length) {
    outboxNotice_ = 'Request ' + finished.map(function (c) { return c.requestId; }).join(', ') + ' submitted successfully.';
    var myTab = $('view-my-requests');
    if (myTab && !myTab.classList.contains('hidden')) loadMyRequests();
  }

  var items = currentEmployee ? outboxItemsFor_(currentEmployee.EmployeeID) : [];
  var html = '';
  if (outboxNotice_) {
    html += '<div class="msg msg-success" role="status">' + MSG_ICON_SUCCESS + '<span>' + escapeHtml_(outboxNotice_) + '</span></div>';
  }
  items.forEach(function (item) {
    var total = item.lines.reduce(function (sum, l) { return sum + (Number(l.amount) || 0); }, 0);
    html += '<div class="outbox-item' + (item.state === 'failed' ? ' outbox-item-failed' : '') + '">' +
      '<div class="outbox-item-main"><strong>New request</strong> &middot; ' + item.lines.length + ' line' +
      (item.lines.length === 1 ? '' : 's') + ' &middot; ' + formatCurrency(total) + '</div>' +
      '<div class="outbox-item-status">' + outboxStatusHtml_(item) + '</div></div>';
  });
  container.innerHTML = html;
}

function wireOutboxView_() {
  var container = $('outbox-container');
  if (!container) return;
  container.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-outbox-action]') : null;
    if (!btn) return;
    if (btn.getAttribute('data-outbox-action') === 'retry') outboxRetry_(btn.getAttribute('data-id'));
    else if (btn.getAttribute('data-outbox-action') === 'discard') outboxDiscard_(btn.getAttribute('data-id'));
  });
  outboxSubscribe_(renderOutbox_);
  outboxInit_(); // reload anything saved by a previous visit and resume sending it
}

// ---- My Requests ----

function loadMyRequests() {
  renderOutbox_();
  var container = $('my-requests-table-container');
  container.innerHTML = '<div class="state-message"><span class="spinner" aria-hidden="true" style="border-color:#e4e7eb;border-top-color:#1e3a5f;"></span><p>Loading your requests...</p></div>';
  loadJoinedRequests_()
    .then(function (requests) {
      var mine = requests.filter(function (req) {
        if (String(req.EmployeeID) !== String(currentEmployee.EmployeeID)) return false;
        // Once a Disbursed request's cycle is finished (the day after its
        // CreditingDate) or a Rejected request's cutoff has passed (the day
        // after its RejectedDate), it drops off the employee's own view — it
        // remains visible forever to Reviewer/Verifier on the "Reviewed &
        // Disbursed" audit tab regardless of this filter.
        if (req.Status === 'Authorized' && req.CreditingDate && isPastCutoffDate_(req.CreditingDate)) return false;
        if (req.Status === 'Rejected' && req.RejectedDate && isPastCutoffDate_(req.RejectedDate)) return false;
        return true;
      });
      renderRequestsTable(container, mine, { showEmployee: false });
    })
    .catch(function (err) {
      container.innerHTML = '<div class="msg msg-error" role="alert">' + MSG_ICON_ERROR + '<span>Failed to load: ' + err.message + '</span></div>';
    });
}
