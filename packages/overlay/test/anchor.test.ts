import { test, expect } from 'bun:test'
import { Window } from 'happy-dom'
import { getAnchor, findAnchor } from '../src/anchor.ts'

function page() {
  const win = new Window()
  const doc = win.document as unknown as Document
  doc.body.innerHTML = `
    <div class="data-table"><table><tbody>
      <tr class="row"><td>Jane</td><td>Terminated</td></tr>
      <tr class="row"><td>Alan Kay</td><td>Terminated</td></tr>
      <tr class="row"><td>Reema Limbad</td><td>Active</td></tr>
    </tbody></table></div>
    <button data-testid="add-btn">Add</button>`
  return doc
}

test('survives sibling insert and class change', () => {
  const doc = page()
  const alan = doc.querySelectorAll('tr')[1]
  const a = getAnchor(alan)
  expect(a.css).toContain('tr:nth-of-type(2)')

  const fresh = doc.createElement('tr')
  fresh.innerHTML = '<td>New Person</td><td>Active</td>'
  doc.querySelector('tbody')!.prepend(fresh) // shifts nth-of-type
  alan.className = 'row selected'

  expect(findAnchor(doc, a)).toBe(alan)
})

test('stable test-id anchor survives text change', () => {
  const doc = page()
  const btn = doc.querySelector('button')!
  const a = getAnchor(btn)
  expect(a.css).toBe('[data-testid="add-btn"]')
  btn.textContent = 'Add employee'
  expect(findAnchor(doc, a)).toBe(btn)
})

test('deleted element becomes detached, not re-attached to a neighbour', () => {
  const doc = page()
  const alan = doc.querySelectorAll('tr')[1]
  const a = getAnchor(alan)
  alan.remove() // Reema now sits at tr:nth-of-type(2)
  expect(findAnchor(doc, a)).toBeNull()
})
