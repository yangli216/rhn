import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MedicationSafetyFailures } from './MedicationSafetyFailures'

describe('MedicationSafetyFailures', () => {
  it('shows Chinese reason and advice, dedupes codes and keeps raw codes in details', () => {
    const { container } = render(<MedicationSafetyFailures
      failureCodes={['REQUIRED_INPUT_MISSING', 'REQUIRED_INPUT_MISSING']}
      ruleExecutions={[{ ruleCode: 'QMED.SKIN_TEST', outcome: 'UNAVAILABLE', failureCode: 'REQUIRED_INPUT_MISSING' }]}
      ruleNames={{ 'QMED.SKIN_TEST': '皮试要求核对' }} />)
    expect(screen.getAllByText(/所需的处方或患者资料不全/)).toHaveLength(1)
    expect(screen.getByText(/皮试要求核对/)).toBeInTheDocument()
    expect(screen.getByText(/处理建议/)).toBeInTheDocument()
    expect(container.querySelector('details')).not.toHaveAttribute('open')
  })

  it('falls back to generic Chinese text for unknown codes', () => {
    render(<MedicationSafetyFailures failureCodes={['SOMETHING_NEW']} />)
    expect(screen.getByText('部分规则未能完成评价')).toBeInTheDocument()
  })

  it('renders nothing without failures', () => {
    const { container } = render(<MedicationSafetyFailures failureCodes={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
