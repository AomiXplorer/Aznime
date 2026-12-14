import React, { Suspense } from 'react';
export default function dynamic(load: () => Promise<any>, options?: { loading?: React.ComponentType }) {
  const Component = React.lazy(async () => { const value = await load(); return { default: value.default || value }; });
  return function Dynamic(props: any) { return <Suspense fallback={options?.loading ? React.createElement(options.loading) : null}><Component {...props} /></Suspense>; };
}
