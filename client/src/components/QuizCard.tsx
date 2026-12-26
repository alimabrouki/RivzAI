import { useId, useState } from "react";
import type { QuizWidget } from "../schemas/tutorWidget";

export function QuizCard({ data }: { data: QuizWidget }) {
  const questionId = useId();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);

  return (
    <section className="tutor-quiz" aria-labelledby={questionId}>
      <p className="tutor-quiz-label">Quick check</p>
      <h3 id={questionId} className="tutor-quiz-question">
        {data.question}
      </h3>

      <div className="tutor-quiz-options" aria-label="Answer options">
        {data.options.map((option, index) => {
          const isSelected = selectedIndex === index;
          const isCorrect = isSubmitted && index === data.correctIndex;
          const isIncorrect = isSubmitted && isSelected && !isCorrect;

          return (
            <button
              key={`${index}-${option}`}
              type="button"
              aria-pressed={isSelected}
              disabled={isSubmitted}
              className={`tutor-quiz-option${isSelected ? " is-selected" : ""}${isCorrect ? " is-correct" : ""}${isIncorrect ? " is-incorrect" : ""}`}
              onClick={() => setSelectedIndex(index)}
            >
              <span className="tutor-quiz-option-letter">
                {String.fromCharCode(65 + index)}
              </span>
              <span>{option}</span>
            </button>
          );
        })}
      </div>

      {isSubmitted && (
        <div className="tutor-quiz-feedback" role="status">
          <strong>
            {selectedIndex === data.correctIndex ? "Correct!" : "Not quite."}
          </strong>
          <p>{data.explanation}</p>
        </div>
      )}

      <button
        type="button"
        className="tutor-quiz-submit"
        disabled={selectedIndex === null || isSubmitted}
        onClick={() => setIsSubmitted(true)}
      >
        Check answer
      </button>
    </section>
  );
}
