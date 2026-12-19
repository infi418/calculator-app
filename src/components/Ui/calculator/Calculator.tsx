import { useEffect, useRef, useState } from 'react'
import {
  apiFetch,
  FEATURES,
  hasFeatureAction,
  type AuthUser,
} from '../../../auth'
import './Calculator.css'
import HistoryPanel from './HistoryPanel'

const BUTTONS = [
  ['7', '8', '9', '/'],
  ['4', '5', '6', '*'],
  ['1', '2', '3', '-'],
  ['0', '.', '=', '+'],
]

type CalculatorProps = {
  user: AuthUser
}

function Calculator({ user }: CalculatorProps) {
  const [expression, setExpression] = useState<string>('')
  const [result, setResult] = useState<string>('')
  const [saveError, setSaveError] = useState<string>('')
  const [historyOpen, setHistoryOpen] = useState<boolean>(false)
  const displayRef = useRef<HTMLInputElement>(null)

  // Keep the newest digits visible when the expression is wider than the display
  useEffect(() => {
    const el = displayRef.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [expression])

  const handleClick = (value: string) => {
    setExpression((prev) => prev + value)
  }

  const clear = () => {
    setExpression('')
    setResult('')
    setSaveError('')
  }

  const calculate = async () => {
    let output: string
    setSaveError('')
    try {
      const evaluated = Function(`return (${expression})`)()
      output = evaluated.toString()
    } catch {
      setResult('Error')
      return
    }
    setResult(output)

    // Saving history requires calculator.write
    if (!hasFeatureAction(user, FEATURES.calculator, 'write')) {
      setSaveError('Not saved: your role cannot write calculator history.')
      return
    }

    try {
      const res = await apiFetch('/api/calculations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expression, result: output }),
      })
      if (res.status === 401) {
        setSaveError('Not saved: sign in required to store history.')
        return
      }
      if (res.status === 403) {
        setSaveError('Not saved: your role cannot save calculations.')
        return
      }
      if (!res.ok) {
        setSaveError(`Not saved: the API returned an error (status ${res.status}).`)
      }
    } catch {
      setSaveError('Not saved: could not reach the calculator API.')
    }
  }

  return (
    <>
      <button
        type="button"
        className="history-toggle"
        aria-label="Open history"
        aria-expanded={historyOpen}
        onClick={() => setHistoryOpen(true)}
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
        History
      </button>

      <div className="calculator">
        <div className="display">
          <input ref={displayRef} type="text" value={expression} readOnly />
          <div className="result">{result !== '' && `= ${result}`}</div>
          {saveError && <div className="save-error">{saveError}</div>}
        </div>

        <div className="buttons">
          {BUTTONS.flat().map((btn) => (
            <button
              key={btn}
              onClick={() => (btn === '=' ? void calculate() : handleClick(btn))}
            >
              {btn}
            </button>
          ))}
          <button className="clear" onClick={clear}>
            c
          </button>
        </div>
      </div>

      <HistoryPanel
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        user={user}
      />
    </>
  )
}

export default Calculator
