import { useEffect, useState } from 'react'

/** Subscribe to the shared client ConfigForm without owning its lifetime. */
export function useConfigForm(form: any): any {
  const [snapshot, setSnapshot] = useState<any>(() => form.getSnapshot())
  useEffect(() => {
    setSnapshot(form.getSnapshot())
    return form.subscribe(() => { setSnapshot(form.getSnapshot()) })
  }, [form])
  return snapshot
}
