export function pageLinks(doc) {
  if (doc.querySelector('meta[name="qinghe-mode"]')?.content === 'static-preview') {
    return {customer:'./customer.html', admin:'./index.html', rider:'./rider.html'};
  }
  return {customer:'/', admin:'/admin', rider:'/rider'};
}
