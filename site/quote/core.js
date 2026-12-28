(() => {
  'use strict';
  const number = (n, hi = 1e9) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= hi;
  // The unit price is rounded in KRW. Preserve the service percentage and USD
  // fractions through all intermediate values; quantity is applied last.
  // Use decimal rational arithmetic for half-step boundaries, even with
  // fractional percentages or exchange rates.
  function fraction(value) {
    const [raw,exp='0']=String(value).split('e');
    const digits = (raw.split('.')[1] || '').length - Number(exp);
    return [BigInt(raw.replace('.',''))*10n**BigInt(Math.max(0,-digits)),10n**BigInt(Math.max(0,digits))];
  }
  function roundUnit(base,rate,dc,fx,fee,margin,step) {
    const [[a,b],[r,s],[d,e],[x,y],[f,g],[m,n]]=[base,rate,dc,fx,fee,margin].map(fraction);
    const top=a*r*(100n*e-d)*x*g*n;
    const bottom=b*100n*s*e*y*(100n*g*n-f*n-m*g)*BigInt(step);
    return bottom>0n ? Number((2n*top+bottom)/(2n*bottom))*step : null;
  }
  window.quoteCalc = data => {
    const {fx, fee, margin, step} = data;
    const ok = number(fx,1e6) && fx>0 && number(fee,100) && number(margin,100)
      && fee + margin < 100 && [1,10,100,1000,10000].includes(step);
    const plans = data.plans.map(plan => {
      const device = plan.lines[0];
      const lines = plan.lines.map(row => {
        const linked = row.kind === 'service' && row.rate != null;
        const list = !linked ? row.list : number(row.rate,100) && number(device.list)
          ? device.list * row.rate / 100 : null;
        const complete = row.sku.trim() && number(list) && number(row.dc,100)
          && number(row.qty,100000) && Number.isInteger(row.qty) && row.qty>0;
        const net = number(list) && number(row.dc,100) ? list*(100-row.dc)/100 : null;
        const total = net==null || !(row.qty>0) ? null : net*row.qty;
        const krw = net!=null && fx>0 ? net*fx : null;
        const unit = ok && krw!=null ? roundUnit(linked ? device.list : list, linked ? row.rate : 100, row.dc,fx,fee,margin,step) : null;
        const amount = unit==null || !(row.qty>0) ? null : unit*row.qty;
        return {...row,list,net,total,krw,unit,amount,valid:!!complete && ok && Number.isSafeInteger(amount)};
      });
      const usd = lines.reduce((s,r)=>s+r.total,0);
      const sum = lines.reduce((s,r)=>s+r.amount,0);
      const cost = usd * fx, extra = sum * fee/100, profit = sum - cost - extra;
      const valid = ok && plan.name.trim().length>0 && lines.length>0 && lines.every(r=>r.valid)
        && Number.isSafeInteger(sum) && cost < Number.MAX_SAFE_INTEGER;
      return {...plan,lines,sum,usd,cost,extra,profit,actual:sum ? profit/sum*100 : null,valid};
    });
    return {...data,ok,plans};
  };
})();
