export function filterLiveQuestions(questions, options = {}) {
  const includeClosed = options.includeClosed !== false;
  return (Array.isArray(questions) ? questions : [])
    .filter((question) => includeClosed || question.status === 'open')
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
}
