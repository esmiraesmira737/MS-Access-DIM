(() => {
  "use strict";

  const STORAGE_KEYS = {
    THEME: "gec_access_theme",
    QUESTIONS: "gec_access_questions_v1",
    PROGRESS: "gec_access_progress_v1"
  };

  const LETTERS = ["A", "B", "C", "D", "E"];
  const EXAM_DURATION_SECONDS = 15 * 60; // 15 минут
  const EXAM_QUESTION_COUNT = 10;

  // ==================== СОСТОЯНИЕ ПРИЛОЖЕНИЯ ====================
  const state = {
    activeTab: "theory", // 'theory' | 'theory-quiz' | 'table-quiz'
    questions: [],
    progress: {
      answers: {}, // { [questionId]: selectedIndex }
      streak: 0,
      bestStreak: 0
    },
    currentIndexByTab: {
      "theory-quiz": 0,
      "table-quiz": 0
    },
    tableFilterOnlyMatching: false,
    exam: {
      active: false,
      finished: false,
      questions: [],
      answers: {},
      currentIndex: 0,
      secondsLeft: EXAM_DURATION_SECONDS,
      startedAt: null,
      timerId: null
    },
    builderTable: {
      columns: ["ID", "Название", "Категория", "Балл"],
      rows: [
        ["1", "Запись 1", "Группа А", "85"],
        ["2", "Запись 2", "Группа Б", "92"],
        ["3", "Запись 3", "Группа А", "74"]
      ],
      matchingRowIndices: [0]
    }
  };

  // ==================== УТИЛИТЫ ====================
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cloneData(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadQuestions() {
    const defaults = cloneData(window.DEFAULT_QUESTIONS || []);
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.QUESTIONS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existingIds = new Set(parsed.map((q) => q.id));
          const missingDefaults = defaults.filter((q) => !existingIds.has(q.id));
          if (missingDefaults.length > 0) {
            const merged = [...parsed, ...missingDefaults];
            localStorage.setItem(STORAGE_KEYS.QUESTIONS, JSON.stringify(merged));
            return merged;
          }
          return parsed;
        }
      }
    } catch (err) {
      console.warn("Не удалось прочитать сохраненные вопросы:", err);
    }
    return defaults;
  }

  function saveQuestions() {
    localStorage.setItem(STORAGE_KEYS.QUESTIONS, JSON.stringify(state.questions));
    updateCategoryCounts();
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PROGRESS);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          answers: parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
          streak: Number(parsed.streak) || 0,
          bestStreak: Number(parsed.bestStreak) || 0
        };
      }
    } catch (err) {
      console.warn("Не удалось прочитать прогресс:", err);
    }
    return { answers: {}, streak: 0, bestStreak: 0 };
  }

  function saveProgress() {
    localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(state.progress));
  }

  // ==================== ТЕМА (DARK / LIGHT) ====================
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = saved ? saved === "dark" : prefersDark;
    document.documentElement.classList.toggle("dark", isDark);
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem(STORAGE_KEYS.THEME, isDark ? "dark" : "light");
  }

  // ==================== СТАТИСТИКА И СЧЕТЧИКИ ====================
  function updateCategoryCounts() {
    const theoryCount = state.questions.filter((q) => q.type === "theory").length;
    const tableCount = state.questions.filter((q) => q.type === "table").length;
    const badgeTheory = document.getElementById("badge-theory-count");
    const badgeTable = document.getElementById("badge-table-count");
    if (badgeTheory) badgeTheory.textContent = theoryCount;
    if (badgeTable) badgeTable.textContent = tableCount;

    const summary = document.getElementById("bank-summary-text");
    if (summary) {
      const customCount = state.questions.filter((q) => q.isCustom).length;
      summary.textContent = `Всего в банке: ${state.questions.length} вопросов (своих: ${customCount}).`;
    }
  }

  function updateProgressUI() {
    const validIds = new Set(state.questions.map((q) => q.id));
    let answered = 0;
    let correct = 0;

    for (const [qId, selectedIdx] of Object.entries(state.progress.answers)) {
      if (!validIds.has(qId)) continue;
      const q = state.questions.find((item) => item.id === qId);
      if (!q) continue;
      answered += 1;
      if (selectedIdx === q.correctIndex) {
        correct += 1;
      }
    }

    const total = state.questions.length || 1;
    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    const progressPct = Math.min(100, Math.round((answered / total) * 100));

    document.getElementById("stat-score").textContent = `${correct} / ${answered}`;
    document.getElementById("stat-accuracy").textContent = `Точность: ${accuracy}%`;
    document.getElementById("stat-streak").textContent = String(state.progress.streak);
    document.getElementById("stat-best-streak").textContent = `Рекорд: ${state.progress.bestStreak}`;
    document.getElementById("stat-progress-pct").textContent = `${progressPct}%`;
    document.getElementById("stat-progress-bar").style.width = `${progressPct}%`;
  }

  // ==================== РЕНДЕРИНГ ТЕКСТА ВОПРОСА И ТАБЛИЦ ====================
  function formatQuestionHTML(text) {
    const lines = String(text).split("\n");
    const queryKeywords = /\b(AND|OR|NOT|Like|Between)\b|<>|>=|<=|Фильтр:|Условие:|Сортировка:/;

    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return "";
        if (queryKeywords.test(trimmed) && lines.length > 1) {
          return `<div class="my-2 px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-950 text-emerald-300 font-mono text-xs sm:text-sm border border-slate-700 overflow-x-auto custom-scrollbar">${escapeHtml(trimmed)}</div>`;
        }
        return `<p class="leading-relaxed">${escapeHtml(trimmed)}</p>`;
      })
      .join("");
  }

  function renderDatabaseTableHTML(table, matchingRowIndices = [], showHighlight = false, allowFilterToggle = false) {
    if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return "";

    const matchSet = new Set(Array.isArray(matchingRowIndices) ? matchingRowIndices : []);
    const hasMatches = showHighlight && matchSet.size > 0;
    const filterActive = allowFilterToggle && hasMatches && state.tableFilterOnlyMatching;

    const headerCells = table.columns
      .map(
        (col) =>
          `<th class="px-3.5 py-2.5 text-left text-xs font-bold uppercase tracking-wider text-white whitespace-nowrap border-r border-navy-800 last:border-r-0">${escapeHtml(col)}</th>`
      )
      .join("");

    const statusHeader = hasMatches
      ? `<th class="px-3 py-2.5 text-center text-xs font-bold uppercase tracking-wider text-emerald-200 whitespace-nowrap">Условие</th>`
      : "";

    const bodyRows = table.rows
      .map((row, rIdx) => {
        const isMatch = matchSet.has(rIdx);
        if (filterActive && !isMatch) return "";

        let rowClass = "bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60";
        if (hasMatches) {
          rowClass = isMatch
            ? "bg-emerald-50/90 dark:bg-emerald-950/50 ring-1 ring-inset ring-emerald-300 dark:ring-emerald-700 font-medium"
            : "bg-white/60 dark:bg-slate-900/40 opacity-50";
        } else if (rIdx % 2 === 1) {
          rowClass = "bg-slate-50/70 dark:bg-slate-800/30 hover:bg-slate-100/70 dark:hover:bg-slate-800/60";
        }

        const cells = table.columns
          .map((_, cIdx) => {
            const val = row[cIdx] !== undefined ? row[cIdx] : "";
            const isMono = typeof val === "number" || /^\d+(\.\d+)?$/.test(String(val)) || /^[A-Z0-9-]{3,}$/.test(String(val));
            return `<td class="px-3.5 py-2.5 text-sm whitespace-nowrap border-r border-slate-200/80 dark:border-slate-700/70 last:border-r-0 ${
              isMono ? "font-mono text-slate-800 dark:text-slate-200" : "text-slate-700 dark:text-slate-200"
            }">${escapeHtml(val)}</td>`;
          })
          .join("");

        const statusCell = hasMatches
          ? `<td class="px-3 py-2.5 text-center whitespace-nowrap">
               ${
                 isMatch
                   ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-600 text-white">✓ Подходит</span>'
                   : '<span class="text-xs text-slate-400">—</span>'
               }
             </td>`
          : "";

        return `<tr class="${rowClass} transition-colors">${cells}${statusCell}</tr>`;
      })
      .join("");

    const filterControl =
      allowFilterToggle && hasMatches
        ? `<button type="button" data-action="toggle-table-filter" class="px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/15 hover:bg-white/25 text-white transition cursor-pointer">
             ${filterActive ? `Показать все (${table.rows.length})` : `Только подходящие (${matchSet.size})`}
           </button>`
        : "";

    return `
      <div class="my-5 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <div class="px-4 py-2.5 bg-navy-800 dark:bg-slate-800 text-white flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <svg class="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <rect x="3" y="3" width="18" height="18" rx="2"></rect>
              <line x1="3" y1="9" x2="21" y2="9"></line>
              <line x1="9" y1="3" x2="9" y2="21"></line>
            </svg>
            <span class="text-sm font-bold">Таблица: «${escapeHtml(table.title || "Данные")}»</span>
          </div>
          <div class="flex items-center gap-3">
            <span class="text-xs font-mono text-slate-300">Полей: ${table.columns.length} • Записей: ${table.rows.length}</span>
            ${filterControl}
          </div>
        </div>
        <div class="overflow-x-auto custom-scrollbar">
          <table class="w-full border-collapse">
            <thead>
              <tr class="bg-navy-900 dark:bg-slate-950 border-b border-slate-700">
                ${headerCells}
                ${statusHeader}
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200 dark:divide-slate-700">
              ${bodyRows}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==================== НАВИГАЦИЯ ПО ВКЛАДКАМ ====================
  function switchTab(tabName) {
    if (state.exam.active && !state.exam.finished) {
      return; // Во время активного экзамена вкладки заблокированы до завершения/выхода
    }
    if (state.exam.active && state.exam.finished) {
      exitExamMode(false);
    }

    state.activeTab = tabName;
    state.tableFilterOnlyMatching = false;

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const isCurrent = btn.dataset.tab === tabName;
      btn.className = isCurrent
        ? "tab-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold whitespace-nowrap transition cursor-pointer bg-navy-800 text-white dark:bg-blue-600 shadow-sm"
        : "tab-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold whitespace-nowrap transition cursor-pointer text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800";
    });

    const viewTheory = document.getElementById("view-theory");
    const viewQuiz = document.getElementById("view-quiz");
    const resultsBox = document.getElementById("exam-results-container");
    const questionContainer = document.getElementById("question-container");

    resultsBox.classList.add("hidden");
    questionContainer.classList.remove("hidden");

    if (tabName === "theory") {
      viewTheory.classList.remove("hidden");
      viewQuiz.classList.add("hidden");
    } else {
      viewTheory.classList.add("hidden");
      viewQuiz.classList.remove("hidden");
      renderQuizWorkspace();
    }
  }
  window.switchTab = switchTab;

  // ==================== ПРАКТИКУМ (ТЕОРИЯ / ТАБЛИЦЫ) ====================
  function getQuestionsForActiveTab() {
    if (state.exam.active) {
      return state.exam.questions;
    }
    const type = state.activeTab === "theory-quiz" ? "theory" : "table";
    return state.questions.filter((q) => q.type === type);
  }

  function renderQuizWorkspace() {
    const isExam = state.exam.active;
    const list = getQuestionsForActiveTab();

    const titleEl = document.getElementById("quiz-mode-title");
    const subtitleEl = document.getElementById("quiz-mode-subtitle");
    const filterControls = document.getElementById("quiz-filter-controls");

    if (isExam) {
      titleEl.textContent = "Симуляция экзамена ГЭЦ (10 вопросов)";
      subtitleEl.textContent = "Ответы проверяются после завершения экзамена. Вы можете переключаться между вопросами.";
      filterControls.classList.add("hidden");
    } else if (state.activeTab === "theory-quiz") {
      titleEl.textContent = "Теоретические тесты ГЭЦ";
      subtitleEl.textContent = "Режим мгновенной проверки: выберите вариант A–E для просмотра пояснения.";
      filterControls.classList.remove("hidden");
    } else {
      titleEl.textContent = "Практические задания по таблицам";
      subtitleEl.textContent = "Проанализируйте таблицу и запрос. После ответа подходящие строки подсветятся зеленым.";
      filterControls.classList.remove("hidden");
    }

    if (list.length === 0) {
      document.getElementById("question-pills").innerHTML = "";
      document.getElementById("question-container").innerHTML = `
        <div class="text-center py-12">
          <p class="text-slate-500 dark:text-slate-400 text-base">В этом разделе пока нет вопросов.</p>
          <button type="button" id="btn-empty-add" class="mt-4 px-4 py-2 rounded-xl bg-navy-800 text-white text-sm font-semibold hover:bg-navy-900 transition cursor-pointer">
            + Добавить первый вопрос
          </button>
        </div>
      `;
      const btnEmpty = document.getElementById("btn-empty-add");
      if (btnEmpty) btnEmpty.addEventListener("click", () => openBuilderModal());
      return;
    }

    let currentIdx = isExam ? state.exam.currentIndex : state.currentIndexByTab[state.activeTab] || 0;
    if (currentIdx >= list.length) currentIdx = 0;
    if (isExam) state.exam.currentIndex = currentIdx;
    else state.currentIndexByTab[state.activeTab] = currentIdx;

    // Рендерим навигационные пилюли
    const pillsHTML = list
      .map((q, idx) => {
        const isCurrent = idx === currentIdx;
        const answerMap = isExam ? state.exam.answers : state.progress.answers;
        const userChoice = answerMap[q.id];
        const isAnswered = userChoice !== undefined;

        let pillStyle = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700";

        if (isExam) {
          if (isAnswered) {
            pillStyle = "bg-navy-100 dark:bg-navy-900 text-navy-900 dark:text-blue-200 border-navy-300 dark:border-blue-700";
          }
        } else if (isAnswered) {
          if (userChoice === q.correctIndex) {
            pillStyle = "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 border-emerald-400 dark:border-emerald-700";
          } else {
            pillStyle = "bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-300 border-rose-400 dark:border-rose-700";
          }
        }

        const ring = isCurrent ? "ring-2 ring-navy-700 dark:ring-blue-400 ring-offset-2 dark:ring-offset-slate-900 font-bold" : "";

        return `<button type="button" data-q-index="${idx}" class="q-pill w-9 h-9 rounded-lg border text-xs font-mono font-semibold transition cursor-pointer ${pillStyle} ${ring}">${idx + 1}</button>`;
      })
      .join("");

    const pillsContainer = document.getElementById("question-pills");
    pillsContainer.innerHTML = pillsHTML;
    pillsContainer.querySelectorAll(".q-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.qIndex);
        state.tableFilterOnlyMatching = false;
        if (isExam) state.exam.currentIndex = idx;
        else state.currentIndexByTab[state.activeTab] = idx;
        renderQuizWorkspace();
      });
    });

    // Рендерим карточку вопроса
    const q = list[currentIdx];
    const answerMap = isExam ? state.exam.answers : state.progress.answers;
    const userChoice = answerMap[q.id];
    const isAnswered = userChoice !== undefined;
    const showFeedback = !isExam && isAnswered;

    const customBadge = q.isCustom
      ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800">Авторский вопрос</span>`
      : "";

    const customActions =
      !isExam && q.isCustom
        ? `<div class="flex items-center gap-2">
             <button type="button" data-action="edit-question" class="px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer">Редактировать</button>
             <button type="button" data-action="delete-question" class="px-2.5 py-1 rounded-lg text-xs font-medium border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer">Удалить</button>
           </div>`
        : "";

    const tableHTML =
      q.type === "table" && q.table
        ? renderDatabaseTableHTML(q.table, q.matchingRowIndices, showFeedback, true)
        : "";

    const optionsHTML = q.options
      .map((opt, idx) => {
        const letter = LETTERS[idx];
        let btnClass =
          "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 hover:border-navy-600 dark:hover:border-blue-500 hover:bg-navy-50/40 dark:hover:bg-slate-800";
        let badgeClass =
          "bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600";
        let statusIcon = "";

        if (isExam) {
          if (userChoice === idx) {
            btnClass =
              "border-navy-700 dark:border-blue-500 bg-navy-50 dark:bg-navy-900/60 ring-1 ring-navy-700 dark:ring-blue-500";
            badgeClass = "bg-navy-800 dark:bg-blue-600 text-white border-navy-800 dark:border-blue-600";
          }
        } else if (isAnswered) {
          if (idx === q.correctIndex) {
            btnClass =
              "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 ring-1 ring-emerald-500 text-emerald-950 dark:text-emerald-100";
            badgeClass = "bg-emerald-600 text-white border-emerald-600";
            statusIcon = `<span class="ml-auto text-xs font-bold text-emerald-700 dark:text-emerald-400 shrink-0">✓ Верно</span>`;
          } else if (idx === userChoice) {
            btnClass =
              "border-rose-500 bg-rose-50 dark:bg-rose-950/50 ring-1 ring-rose-500 text-rose-950 dark:text-rose-100";
            badgeClass = "bg-rose-600 text-white border-rose-600";
            statusIcon = `<span class="ml-auto text-xs font-bold text-rose-700 dark:text-rose-400 shrink-0">✕ Ваш выбор</span>`;
          } else {
            btnClass = "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 opacity-65";
          }
        }

        const disabledAttr = !isExam && isAnswered ? "disabled" : "";

        return `
          <button
            type="button"
            data-option-index="${idx}"
            ${disabledAttr}
            class="option-btn w-full text-left p-3.5 sm:p-4 rounded-xl border transition flex items-center gap-3.5 ${
              !isExam && isAnswered ? "cursor-default" : "cursor-pointer"
            } ${btnClass}"
          >
            <span class="w-8 h-8 rounded-lg border font-mono font-bold text-sm flex items-center justify-center shrink-0 transition ${badgeClass}">
              ${letter}
            </span>
            <span class="text-sm sm:text-base font-medium leading-snug">${escapeHtml(opt)}</span>
            ${statusIcon}
          </button>
        `;
      })
      .join("");

    const explanationHTML = showFeedback
      ? (() => {
          const isCorrect = userChoice === q.correctIndex;
          return `
            <div class="mt-6 p-4 sm:p-5 rounded-xl border fade-in ${
              isCorrect
                ? "bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800"
                : "bg-rose-50/80 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800"
            }">
              <div class="flex items-center gap-2 font-bold text-base ${
                isCorrect ? "text-emerald-800 dark:text-emerald-300" : "text-rose-800 dark:text-rose-300"
              }">
                <span>${isCorrect ? "✓ Правильный ответ!" : `✕ Неверно. Правильный вариант: ${LETTERS[q.correctIndex]}`}</span>
              </div>
              <div class="mt-2.5 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                <strong class="block text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Пояснение (разбор решения):</strong>
                ${escapeHtml(q.explanation)}
              </div>
            </div>
          `;
        })()
      : "";

    const container = document.getElementById("question-container");
    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div class="flex flex-wrap items-center gap-2">
          <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-navy-100 dark:bg-navy-900 text-navy-800 dark:text-blue-300 font-mono">
            Вопрос ${currentIdx + 1} из ${list.length}
          </span>
          <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            ${escapeHtml(q.topic || (q.type === "table" ? "Работа с таблицами" : "Теория БД"))}
          </span>
          ${customBadge}
        </div>
        ${customActions}
      </div>

      <div class="mt-5 text-base sm:text-lg font-semibold text-slate-900 dark:text-white space-y-2">
        ${formatQuestionHTML(q.question)}
      </div>

      ${tableHTML}

      <div class="mt-5 space-y-2.5">
        ${optionsHTML}
      </div>

      ${explanationHTML}

      <div class="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
        <button
          type="button"
          data-action="prev-q"
          ${currentIdx === 0 ? "disabled" : ""}
          class="px-4 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
        >
          ← Предыдущий
        </button>
        <button
          type="button"
          data-action="next-q"
          ${currentIdx === list.length - 1 ? "disabled" : ""}
          class="px-4 py-2 rounded-xl text-sm font-semibold bg-navy-800 hover:bg-navy-900 dark:bg-blue-600 dark:hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
        >
          Следующий →
        </button>
      </div>
    `;

    // Навешиваем обработчики внутри карточки
    container.querySelectorAll(".option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosenIdx = Number(btn.dataset.optionIndex);
        handleOptionSelect(q, chosenIdx);
      });
    });

    const btnPrev = container.querySelector('[data-action="prev-q"]');
    const btnNext = container.querySelector('[data-action="next-q"]');
    if (btnPrev) {
      btnPrev.addEventListener("click", () => {
        state.tableFilterOnlyMatching = false;
        if (isExam) state.exam.currentIndex = Math.max(0, currentIdx - 1);
        else state.currentIndexByTab[state.activeTab] = Math.max(0, currentIdx - 1);
        renderQuizWorkspace();
      });
    }
    if (btnNext) {
      btnNext.addEventListener("click", () => {
        state.tableFilterOnlyMatching = false;
        if (isExam) state.exam.currentIndex = Math.min(list.length - 1, currentIdx + 1);
        else state.currentIndexByTab[state.activeTab] = Math.min(list.length - 1, currentIdx + 1);
        renderQuizWorkspace();
      });
    }

    const btnToggleFilter = container.querySelector('[data-action="toggle-table-filter"]');
    if (btnToggleFilter) {
      btnToggleFilter.addEventListener("click", () => {
        state.tableFilterOnlyMatching = !state.tableFilterOnlyMatching;
        renderQuizWorkspace();
      });
    }

    const btnEdit = container.querySelector('[data-action="edit-question"]');
    if (btnEdit) {
      btnEdit.addEventListener("click", () => openBuilderModal(q));
    }

    const btnDelete = container.querySelector('[data-action="delete-question"]');
    if (btnDelete) {
      btnDelete.addEventListener("click", () => {
        if (!confirm("Удалить этот пользовательский вопрос из базы?")) return;
        state.questions = state.questions.filter((item) => item.id !== q.id);
        delete state.progress.answers[q.id];
        saveQuestions();
        saveProgress();
        updateProgressUI();
        renderQuizWorkspace();
      });
    }
  }

  function handleOptionSelect(q, chosenIdx) {
    if (state.exam.active) {
      state.exam.answers[q.id] = chosenIdx;
      updateExamProgressBanner();
      renderQuizWorkspace();
      return;
    }

    if (state.progress.answers[q.id] !== undefined) return;

    state.progress.answers[q.id] = chosenIdx;
    if (chosenIdx === q.correctIndex) {
      state.progress.streak += 1;
      if (state.progress.streak > state.progress.bestStreak) {
        state.progress.bestStreak = state.progress.streak;
      }
    } else {
      state.progress.streak = 0;
    }

    saveProgress();
    updateProgressUI();
    renderQuizWorkspace();
  }

  // ==================== РЕЖИМ ЭКЗАМЕНА ГЭЦ ====================
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatTime(totalSeconds) {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function updateExamProgressBanner() {
    const answeredCount = Object.keys(state.exam.answers).length;
    const total = state.exam.questions.length;
    document.getElementById("exam-progress-text").textContent = `Отвечено: ${answeredCount} из ${total}`;

    const timerEl = document.getElementById("exam-timer");
    const badgeEl = document.getElementById("exam-timer-badge");
    timerEl.textContent = formatTime(state.exam.secondsLeft);

    badgeEl.classList.remove("border-amber-400", "text-amber-300", "border-rose-500", "text-rose-300", "animate-pulse");
    if (state.exam.secondsLeft <= 30) {
      badgeEl.classList.add("border-rose-500", "text-rose-300", "animate-pulse");
    } else if (state.exam.secondsLeft <= 120) {
      badgeEl.classList.add("border-amber-400", "text-amber-300");
    }
  }

  function startExamMode() {
    if (state.questions.length === 0) {
      alert("Банк вопросов пуст. Добавьте вопросы перед запуском экзамена.");
      return;
    }

    const theoryPool = shuffleArray(state.questions.filter((q) => q.type === "theory"));
    const tablePool = shuffleArray(state.questions.filter((q) => q.type === "table"));

    let selected = [];
    const half = Math.floor(EXAM_QUESTION_COUNT / 2);
    selected.push(...theoryPool.slice(0, half));
    selected.push(...tablePool.slice(0, half));

    if (selected.length < EXAM_QUESTION_COUNT) {
      const usedIds = new Set(selected.map((q) => q.id));
      const remaining = shuffleArray(state.questions.filter((q) => !usedIds.has(q.id)));
      selected.push(...remaining.slice(0, EXAM_QUESTION_COUNT - selected.length));
    }
    selected = shuffleArray(selected);

    if (state.exam.timerId) clearInterval(state.exam.timerId);

    state.exam = {
      active: true,
      finished: false,
      questions: selected,
      answers: {},
      currentIndex: 0,
      secondsLeft: EXAM_DURATION_SECONDS,
      startedAt: Date.now(),
      timerId: null
    };

    document.getElementById("hero-section").classList.add("hidden");
    document.getElementById("main-tabs-nav").classList.add("hidden");
    document.getElementById("exam-banner").classList.remove("hidden");
    document.getElementById("view-theory").classList.add("hidden");
    document.getElementById("view-quiz").classList.remove("hidden");
    document.getElementById("exam-results-container").classList.add("hidden");
    document.getElementById("question-container").classList.remove("hidden");

    updateExamProgressBanner();
    renderQuizWorkspace();

    state.exam.timerId = setInterval(() => {
      state.exam.secondsLeft -= 1;
      if (state.exam.secondsLeft <= 0) {
        state.exam.secondsLeft = 0;
        updateExamProgressBanner();
        finishExamMode(true);
      } else {
        updateExamProgressBanner();
      }
    }, 1000);
  }

  function finishExamMode(autoSubmitted = false) {
    if (!state.exam.active || state.exam.finished) return;

    const total = state.exam.questions.length;
    const answeredCount = Object.keys(state.exam.answers).length;
    if (!autoSubmitted && answeredCount < total) {
      const ok = confirm(`Вы ответили на ${answeredCount} из ${total} вопросов. Завершить экзамен сейчас?`);
      if (!ok) return;
    }

    clearInterval(state.exam.timerId);
    state.exam.timerId = null;
    state.exam.finished = true;

    const spentSeconds = EXAM_DURATION_SECONDS - state.exam.secondsLeft;
    let totalCorrect = 0;
    let theoryTotal = 0;
    let theoryCorrect = 0;
    let tableTotal = 0;
    let tableCorrect = 0;

    state.exam.questions.forEach((q) => {
      const userAns = state.exam.answers[q.id];
      const isRight = userAns === q.correctIndex;
      if (isRight) totalCorrect += 1;
      if (q.type === "theory") {
        theoryTotal += 1;
        if (isRight) theoryCorrect += 1;
      } else {
        tableTotal += 1;
        if (isRight) tableCorrect += 1;
      }
    });

    const pct = total > 0 ? Math.round((totalCorrect / total) * 100) : 0;
    let verdict = "Требуется дополнительная практика";
    let verdictColor = "text-rose-600 dark:text-rose-400";
    if (pct >= 80) {
      verdict = "Отличный результат! Высокая готовность к ГЭЦ";
      verdictColor = "text-emerald-600 dark:text-emerald-400";
    } else if (pct >= 50) {
      verdict = "Хорошая база, разберите допущенные ошибки";
      verdictColor = "text-amber-600 dark:text-amber-400";
    }

    document.getElementById("question-container").classList.add("hidden");
    document.getElementById("question-pills").innerHTML = "";
    document.getElementById("quiz-mode-title").textContent = "Результаты экзамена ГЭЦ";
    document.getElementById("quiz-mode-subtitle").textContent = autoSubmitted
      ? "Время вышло — экзамен завершен автоматически."
      : "Подробный разбор ваших ответов и логики запросов.";

    const reviewCardsHTML = state.exam.questions
      .map((q, idx) => {
        const userAns = state.exam.answers[q.id];
        const isRight = userAns === q.correctIndex;
        const userLetter = userAns !== undefined ? `${LETTERS[userAns]}) ${q.options[userAns]}` : "Нет ответа";
        const correctLetter = `${LETTERS[q.correctIndex]}) ${q.options[q.correctIndex]}`;
        const tableHTML = q.type === "table" && q.table ? renderDatabaseTableHTML(q.table, q.matchingRowIndices, true, false) : "";

        return `
          <div class="bg-white dark:bg-slate-900 rounded-2xl border ${
            isRight ? "border-emerald-300 dark:border-emerald-800" : "border-rose-300 dark:border-rose-800"
          } p-5 sm:p-6 shadow-sm">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  № ${idx + 1} • ${q.type === "table" ? "Таблица" : "Теория"}
                </span>
                <span class="text-xs font-medium text-slate-500 dark:text-slate-400">${escapeHtml(q.topic || "")}</span>
              </div>
              <span class="px-3 py-1 rounded-full text-xs font-bold ${
                isRight
                  ? "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300"
                  : "bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-300"
              }">
                ${isRight ? "✓ Верно" : "✕ Ошибка"}
              </span>
            </div>

            <div class="text-sm sm:text-base font-semibold text-slate-900 dark:text-white space-y-1.5">
              ${formatQuestionHTML(q.question)}
            </div>

            ${tableHTML}

            <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div class="text-xs text-slate-500 dark:text-slate-400 mb-0.5">Ваш ответ:</div>
                <div class="font-semibold ${isRight ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400"}">
                  ${escapeHtml(userLetter)}
                </div>
              </div>
              <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                <div class="text-xs text-emerald-700 dark:text-emerald-400 mb-0.5">Правильный ответ:</div>
                <div class="font-semibold text-emerald-900 dark:text-emerald-200">
                  ${escapeHtml(correctLetter)}
                </div>
              </div>
            </div>

            <div class="mt-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              <strong>Пояснение:</strong> ${escapeHtml(q.explanation)}
            </div>
          </div>
        `;
      })
      .join("");

    const resultsBox = document.getElementById("exam-results-container");
    resultsBox.innerHTML = `
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 sm:p-8">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Итоговый балл экзамена</div>
            <div class="mt-1 flex items-baseline gap-3">
              <span class="text-4xl sm:text-5xl font-extrabold font-mono text-navy-900 dark:text-white">${totalCorrect} / ${total}</span>
              <span class="text-xl font-bold text-emerald-600 dark:text-emerald-400">(${pct}%)</span>
            </div>
            <p class="mt-2 text-sm sm:text-base font-semibold ${verdictColor}">${verdict}</p>
          </div>

          <div class="grid grid-cols-3 gap-3 text-center">
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div class="text-xs text-slate-500 dark:text-slate-400">Теория</div>
              <div class="mt-1 text-lg font-bold font-mono text-navy-900 dark:text-white">${theoryCorrect}/${theoryTotal}</div>
            </div>
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div class="text-xs text-slate-500 dark:text-slate-400">Таблицы</div>
              <div class="mt-1 text-lg font-bold font-mono text-navy-900 dark:text-white">${tableCorrect}/${tableTotal}</div>
            </div>
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div class="text-xs text-slate-500 dark:text-slate-400">Время</div>
              <div class="mt-1 text-lg font-bold font-mono text-navy-900 dark:text-white">${formatTime(spentSeconds)}</div>
            </div>
          </div>
        </div>

        <div class="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-3">
          <button type="button" id="btn-retry-exam" class="px-5 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer">
            Пройти новый вариант экзамена
          </button>
          <button type="button" id="btn-back-to-practice" class="px-5 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer">
            Вернуться к тренажеру
          </button>
        </div>
      </div>

      <h4 class="text-lg font-bold text-navy-900 dark:text-white">Разбор ошибок и решений</h4>
      <div class="space-y-4">
        ${reviewCardsHTML}
      </div>
    `;

    resultsBox.classList.remove("hidden");

    document.getElementById("btn-retry-exam").addEventListener("click", startExamMode);
    document.getElementById("btn-back-to-practice").addEventListener("click", () => exitExamMode(false));
  }

  function exitExamMode(askConfirm = true) {
    if (askConfirm && state.exam.active && !state.exam.finished) {
      if (!confirm("Выйти из режима экзамена? Текущие ответы экзамена не сохранятся.")) return;
    }

    if (state.exam.timerId) clearInterval(state.exam.timerId);
    state.exam.active = false;
    state.exam.finished = false;
    state.exam.timerId = null;

    document.getElementById("exam-banner").classList.add("hidden");
    document.getElementById("hero-section").classList.remove("hidden");
    document.getElementById("main-tabs-nav").classList.remove("hidden");
    document.getElementById("exam-results-container").classList.add("hidden");
    document.getElementById("question-container").classList.remove("hidden");

    switchTab(state.activeTab);
  }

  // ==================== КОНСТРУКТОР ВОПРОСОВ И JSON ====================
  function showBuilderAlert(message, type = "success") {
    const el = document.getElementById("builder-alert");
    el.className =
      type === "error"
        ? "p-3 rounded-xl text-sm font-medium bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800"
        : "p-3 rounded-xl text-sm font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800";
    el.textContent = message;
    el.classList.remove("hidden");
  }

  function hideBuilderAlert() {
    document.getElementById("builder-alert").classList.add("hidden");
  }

  function renderBuilderTableGrid() {
    const grid = document.getElementById("builder-table-grid");
    const { columns, rows, matchingRowIndices } = state.builderTable;
    const matchSet = new Set(matchingRowIndices);

    const colInputs = columns
      .map(
        (col, cIdx) => `
          <th class="p-2 bg-navy-900 border-r border-navy-800 min-w-[120px]">
            <input
              type="text"
              data-col-idx="${cIdx}"
              value="${escapeHtml(col)}"
              placeholder="Поле ${cIdx + 1}"
              class="builder-col-input w-full px-2 py-1 rounded bg-navy-800 text-white text-xs font-bold border border-navy-700 focus:outline-none focus:ring-1 focus:ring-emerald-400"
            />
          </th>
        `
      )
      .join("");

    const bodyRows = rows
      .map((row, rIdx) => {
        const isChecked = matchSet.has(rIdx);
        const cells = columns
          .map((_, cIdx) => {
            const val = row[cIdx] !== undefined ? row[cIdx] : "";
            return `
              <td class="p-1.5 border-r border-slate-200 dark:border-slate-700">
                <input
                  type="text"
                  data-row-idx="${rIdx}"
                  data-cell-col="${cIdx}"
                  value="${escapeHtml(val)}"
                  placeholder="Значение"
                  class="builder-cell-input w-full px-2 py-1 rounded bg-transparent text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-1 focus:ring-navy-500"
                />
              </td>
            `;
          })
          .join("");

        return `
          <tr class="border-t border-slate-200 dark:border-slate-700 ${isChecked ? "bg-emerald-50/70 dark:bg-emerald-950/30" : ""}">
            <td class="p-2 text-center border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
              <label class="inline-flex items-center gap-1.5 cursor-pointer text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <input type="checkbox" data-match-row="${rIdx}" ${isChecked ? "checked" : ""} class="builder-match-cb accent-emerald-600 w-4 h-4 cursor-pointer" />
                <span>Подходит</span>
              </label>
            </td>
            ${cells}
          </tr>
        `;
      })
      .join("");

    grid.innerHTML = `
      <table class="w-full border-collapse">
        <thead>
          <tr>
            <th class="p-2 bg-navy-900 text-emerald-300 text-xs font-bold border-r border-navy-800 whitespace-nowrap">Подсветка</th>
            ${colInputs}
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
        </tbody>
      </table>
    `;

    grid.querySelectorAll(".builder-col-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const cIdx = Number(inp.dataset.colIdx);
        state.builderTable.columns[cIdx] = inp.value;
      });
    });

    grid.querySelectorAll(".builder-cell-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const rIdx = Number(inp.dataset.rowIdx);
        const cIdx = Number(inp.dataset.cellCol);
        state.builderTable.rows[rIdx][cIdx] = inp.value;
      });
    });

    grid.querySelectorAll(".builder-match-cb").forEach((cb) => {
      cb.addEventListener("change", () => {
        const rIdx = Number(cb.dataset.matchRow);
        const set = new Set(state.builderTable.matchingRowIndices);
        if (cb.checked) set.add(rIdx);
        else set.delete(rIdx);
        state.builderTable.matchingRowIndices = Array.from(set).sort((a, b) => a - b);
        renderBuilderTableGrid();
      });
    });
  }

  function syncBuilderTypeVisibility() {
    const selectedType = document.querySelector('input[name="qType"]:checked')?.value || "theory";
    const tableSection = document.getElementById("builder-table-section");
    if (selectedType === "table") {
      tableSection.classList.remove("hidden");
      renderBuilderTableGrid();
    } else {
      tableSection.classList.add("hidden");
    }
  }

  function openBuilderModal(questionToEdit = null) {
    hideBuilderAlert();
    updateCategoryCounts();

    const modal = document.getElementById("builder-modal");
    const editIdInput = document.getElementById("builder-edit-id");
    const titleEl = document.getElementById("builder-modal-title");
    const topicInput = document.getElementById("builder-topic");
    const questionInput = document.getElementById("builder-question");
    const explanationInput = document.getElementById("builder-explanation");
    const tableTitleInput = document.getElementById("builder-table-title");

    if (questionToEdit) {
      titleEl.textContent = "Редактировать вопрос";
      editIdInput.value = questionToEdit.id;
      document.querySelector(`input[name="qType"][value="${questionToEdit.type}"]`).checked = true;
      topicInput.value = questionToEdit.topic || "";
      questionInput.value = questionToEdit.question || "";
      explanationInput.value = questionToEdit.explanation || "";

      document.querySelectorAll(".builder-opt-input").forEach((inp, idx) => {
        inp.value = questionToEdit.options[idx] || "";
      });
      const correctRadio = document.querySelector(`input[name="correctOpt"][value="${questionToEdit.correctIndex}"]`);
      if (correctRadio) correctRadio.checked = true;

      if (questionToEdit.type === "table" && questionToEdit.table) {
        tableTitleInput.value = questionToEdit.table.title || "Таблица";
        state.builderTable = {
          columns: cloneData(questionToEdit.table.columns),
          rows: cloneData(questionToEdit.table.rows).map((r) => r.map((cell) => String(cell))),
          matchingRowIndices: cloneData(questionToEdit.matchingRowIndices || [])
        };
      }
    } else {
      titleEl.textContent = "Добавить новый вопрос (Панель преподавателя)";
      editIdInput.value = "";
      document.querySelector('input[name="qType"][value="theory"]').checked = true;
      topicInput.value = "";
      questionInput.value = "";
      explanationInput.value = "";
      tableTitleInput.value = "Студенты";
      document.querySelectorAll(".builder-opt-input").forEach((inp) => (inp.value = ""));
      document.querySelector('input[name="correctOpt"][value="0"]').checked = true;

      state.builderTable = {
        columns: ["ID", "Имя", "Предмет", "Балл"],
        rows: [
          ["1", "Анар", "Информатика", "90"],
          ["2", "Нигяр", "Математика", "85"],
          ["3", "Рустам", "Информатика", "72"]
        ],
        matchingRowIndices: [0]
      };
    }

    syncBuilderTypeVisibility();
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  }

  function closeBuilderModal() {
    const modal = document.getElementById("builder-modal");
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }

  function handleSaveQuestion(e) {
    e.preventDefault();
    hideBuilderAlert();

    const editId = document.getElementById("builder-edit-id").value.trim();
    const type = document.querySelector('input[name="qType"]:checked').value;
    const topic = document.getElementById("builder-topic").value.trim() || (type === "table" ? "Пользовательский запрос" : "Пользовательская теория");
    const questionText = document.getElementById("builder-question").value.trim();
    const explanation = document.getElementById("builder-explanation").value.trim();
    const options = Array.from(document.querySelectorAll(".builder-opt-input")).map((inp) => inp.value.trim());
    const correctIndex = Number(document.querySelector('input[name="correctOpt"]:checked').value);

    if (!questionText || options.some((o) => !o) || !explanation) {
      showBuilderAlert("Пожалуйста, заполните текст вопроса, все 5 вариантов ответа (A–E) и пояснение.", "error");
      return;
    }

    const newQuestion = {
      id: editId || `custom_${Date.now()}`,
      type,
      topic,
      question: questionText,
      options,
      correctIndex,
      explanation,
      isCustom: true
    };

    if (type === "table") {
      const tableTitle = document.getElementById("builder-table-title").value.trim() || "Таблица";
      const cleanCols = state.builderTable.columns.map((c, idx) => String(c).trim() || `Поле_${idx + 1}`);
      const cleanRows = state.builderTable.rows.map((r) =>
        cleanCols.map((_, cIdx) => {
          const raw = r[cIdx] !== undefined ? String(r[cIdx]).trim() : "";
          if (raw !== "" && !Number.isNaN(Number(raw)) && /^-?\d+(\.\d+)?$/.test(raw)) {
            return Number(raw);
          }
          return raw;
        })
      );

      newQuestion.table = {
        title: tableTitle,
        columns: cleanCols,
        rows: cleanRows
      };
      newQuestion.matchingRowIndices = state.builderTable.matchingRowIndices.filter(
        (idx) => idx >= 0 && idx < cleanRows.length
      );
    }

    if (editId) {
      const idx = state.questions.findIndex((item) => item.id === editId);
      if (idx !== -1) {
        state.questions[idx] = newQuestion;
      } else {
        state.questions.push(newQuestion);
      }
    } else {
      state.questions.push(newQuestion);
    }

    saveQuestions();
    updateProgressUI();

    const targetTab = type === "table" ? "table-quiz" : "theory-quiz";
    const tabQuestions = state.questions.filter((q) => q.type === type);
    const savedIndex = tabQuestions.findIndex((q) => q.id === newQuestion.id);
    if (savedIndex !== -1) {
      state.currentIndexByTab[targetTab] = savedIndex;
    }

    closeBuilderModal();
    if (!state.exam.active) {
      switchTab(targetTab);
    }
  }

  function exportQuestionsJSON() {
    const payload = {
      app: "MS Access Тренажер ГЭЦ (DİM)",
      exportedAt: new Date().toISOString(),
      questions: state.questions
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gec_access_questions_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showBuilderAlert(`Экспортировано вопросов: ${state.questions.length}. Файл JSON сохранен.`);
  }

  function handleImportJSON(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const incoming = Array.isArray(parsed) ? parsed : parsed.questions;
        if (!Array.isArray(incoming) || incoming.length === 0) {
          throw new Error("Некорректный формат файла: ожидается массив вопросов.");
        }

        const valid = incoming.filter(
          (q) =>
            q &&
            (q.type === "theory" || q.type === "table") &&
            typeof q.question === "string" &&
            Array.isArray(q.options) &&
            q.options.length === 5 &&
            typeof q.correctIndex === "number"
        );

        if (valid.length === 0) {
          throw new Error("В файле не найдено корректных вопросов формата ГЭЦ (5 вариантов ответа).");
        }

        const existingIds = new Set(state.questions.map((q) => q.id));
        let added = 0;
        valid.forEach((q, idx) => {
          const normalized = cloneData(q);
          if (!normalized.id || existingIds.has(normalized.id)) {
            normalized.id = `imp_${Date.now()}_${idx}`;
            normalized.isCustom = true;
          }
          existingIds.add(normalized.id);
          state.questions.push(normalized);
          added += 1;
        });

        saveQuestions();
        updateProgressUI();
        if (state.activeTab !== "theory" && !state.exam.active) {
          renderQuizWorkspace();
        }
        showBuilderAlert(`Успешно импортировано вопросов: ${added}.`);
      } catch (err) {
        showBuilderAlert(`Ошибка импорта: ${err.message}`, "error");
      } finally {
        e.target.value = "";
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function restoreDefaultBank() {
    if (!confirm("Удалить все добавленные/импортированные вопросы и восстановить стандартную базу ГЭЦ?")) return;
    state.questions = cloneData(window.DEFAULT_QUESTIONS || []);
    saveQuestions();
    state.currentIndexByTab = { "theory-quiz": 0, "table-quiz": 0 };
    updateProgressUI();
    if (state.activeTab !== "theory" && !state.exam.active) {
      renderQuizWorkspace();
    }
    showBuilderAlert("Стандартная база вопросов ГЭЦ успешно восстановлена.");
  }

  // ==================== ИНИЦИАЛИЗАЦИЯ ====================
  function bindEvents() {
    document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.getElementById("btn-reset-progress").addEventListener("click", () => {
      if (!confirm("Сбросить счет, серию правильных ответов и отметки прогресса?")) return;
      state.progress = { answers: {}, streak: 0, bestStreak: 0 };
      saveProgress();
      updateProgressUI();
      if (state.activeTab !== "theory" && !state.exam.active) {
        renderQuizWorkspace();
      }
    });

    document.getElementById("btn-clear-mode-answers").addEventListener("click", () => {
      const list = getQuestionsForActiveTab();
      list.forEach((q) => {
        delete state.progress.answers[q.id];
      });
      state.currentIndexByTab[state.activeTab] = 0;
      state.tableFilterOnlyMatching = false;
      saveProgress();
      updateProgressUI();
      renderQuizWorkspace();
    });

    // Экзамен
    document.getElementById("btn-start-exam").addEventListener("click", startExamMode);
    document.getElementById("btn-finish-exam").addEventListener("click", () => finishExamMode(false));
    document.getElementById("btn-exit-exam").addEventListener("click", () => exitExamMode(true));

    // Конструктор
    document.getElementById("btn-open-builder").addEventListener("click", () => openBuilderModal());
    document.getElementById("btn-close-builder").addEventListener("click", closeBuilderModal);
    document.getElementById("btn-cancel-builder").addEventListener("click", closeBuilderModal);
    document.getElementById("question-builder-form").addEventListener("submit", handleSaveQuestion);

    document.querySelectorAll('input[name="qType"]').forEach((radio) => {
      radio.addEventListener("change", syncBuilderTypeVisibility);
    });

    // Динамическая таблица в конструкторе
    document.getElementById("btn-add-col").addEventListener("click", () => {
      if (state.builderTable.columns.length >= 8) {
        showBuilderAlert("Максимум 8 столбцов в таблице конструктора.", "error");
        return;
      }
      hideBuilderAlert();
      state.builderTable.columns.push(`Поле_${state.builderTable.columns.length + 1}`);
      state.builderTable.rows.forEach((r) => r.push(""));
      renderBuilderTableGrid();
    });

    document.getElementById("btn-rem-col").addEventListener("click", () => {
      if (state.builderTable.columns.length <= 2) {
        showBuilderAlert("В таблице должно оставаться минимум 2 столбца.", "error");
        return;
      }
      hideBuilderAlert();
      state.builderTable.columns.pop();
      state.builderTable.rows.forEach((r) => r.pop());
      renderBuilderTableGrid();
    });

    document.getElementById("btn-add-row").addEventListener("click", () => {
      if (state.builderTable.rows.length >= 12) {
        showBuilderAlert("Максимум 12 строк в таблице конструктора.", "error");
        return;
      }
      hideBuilderAlert();
      state.builderTable.rows.push(new Array(state.builderTable.columns.length).fill(""));
      renderBuilderTableGrid();
    });

    document.getElementById("btn-rem-row").addEventListener("click", () => {
      if (state.builderTable.rows.length <= 1) {
        showBuilderAlert("В таблице должна быть минимум 1 строка.", "error");
        return;
      }
      hideBuilderAlert();
      const removedIdx = state.builderTable.rows.length - 1;
      state.builderTable.rows.pop();
      state.builderTable.matchingRowIndices = state.builderTable.matchingRowIndices.filter((i) => i < removedIdx);
      renderBuilderTableGrid();
    });

    // JSON Экспорт / Импорт / Сброс
    document.getElementById("btn-export-json").addEventListener("click", exportQuestionsJSON);
    document.getElementById("input-import-json").addEventListener("change", handleImportJSON);
    document.getElementById("btn-restore-defaults").addEventListener("click", restoreDefaultBank);

    // Закрытие модального окна по Escape или клику вне карточки
    document.getElementById("builder-modal").addEventListener("click", (e) => {
      if (e.target.id === "builder-modal") closeBuilderModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !document.getElementById("builder-modal").classList.contains("hidden")) {
        closeBuilderModal();
      }
    });
  }

  function init() {
    initTheme();
    state.questions = loadQuestions();
    state.progress = loadProgress();
    updateCategoryCounts();
    updateProgressUI();
    bindEvents();
    switchTab("theory");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
