(() => {
  'use strict';
  const number = (n, hi = 1e9) => Number.isFinite(n) && n >= 0 && n <= hi;
  const marginOK = n => number(n,100) && n < 100;
  const discounted = (list,dc) => number(list) && number(dc,100) ? list*(100-dc)/100 : null;
  const portion = (base,rate) => number(base) && number(rate,100) ? base*rate/100 : null;
  const sell = (base,margin) => base!=null && marginOK(margin) ? base*100/(100-margin) : null;
  // Keep line totals unrounded through both sales stages. Only format in the UI and workbook.
  window.quoteCalc = data => {
    const {fx,margin,reseller}=data;
    const fxOK=number(fx,1e6) && fx>0;
    const ok=fxOK && marginOK(margin) && marginOK(reseller);
    const plans=data.plans.map(plan=>{
      const base=plan.lines[0];
      const lines=plan.lines.map(row=>{
        const service=row.kind==='service';
        const list=service && row.rate!=null ? portion(base.list,row.rate) : row.list;
        const linkedNet=service && row.netRate!=null;
        const net=linkedNet ? portion(discounted(base.list,base.dc),row.netRate) : discounted(list,row.dc);
        const dc=!linkedNet ? row.dc : net==null || !number(list) ? null :
          list===0 ? (net===0?0:null) : (list-net)*100/list;
        const qtyOK=Number.isInteger(row.qty) && row.qty>0 && row.qty<=100000;
        const listTotal=number(list) && qtyOK ? list*row.qty : null;
        const total=net!=null && number(dc,100) && qtyOK ? net*row.qty : null;
        const krw=fxOK && total!=null ? total*fx : null;
        const distributor=sell(krw,margin);
        const amount=sell(distributor,reseller);
        const unit=amount==null ? null : amount/row.qty;
        const valid=ok && !!row.sku.trim() && listTotal!=null && amount!=null && number(amount,Number.MAX_SAFE_INTEGER);
        return {...row,list,dc,net,listTotal,total,krw,distributor,amount,unit,valid};
      });
      const subtotal=key=>lines.length && lines.every(l=>l.sku.trim() && Number.isFinite(l[key]))
        ? lines.reduce((s,l)=>s+l[key],0) : null;
      const listTotal=subtotal('listTotal'),usd=subtotal('total'),cost=subtotal('krw');
      const distributor=subtotal('distributor'),sum=subtotal('amount');
      const valid=ok && !!plan.name.trim() && lines.every(l=>l.valid) && number(sum,Number.MAX_SAFE_INTEGER);
      return {...plan,lines,listTotal,usd,cost,distributor,sum,valid};
    });
    return {...data,ok,plans};
  };
})();
