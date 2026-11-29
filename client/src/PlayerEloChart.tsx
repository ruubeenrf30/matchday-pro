import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

type EloPoint = { index:number; elo:number; label:string }

export default function PlayerEloChart({ data }: { data:EloPoint[] }) {
  return <ResponsiveContainer width="100%" height="100%">
    <AreaChart data={data}>
      <defs>
        <linearGradient id="elo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="5%" stopColor="#dfff73" stopOpacity={.35}/>
          <stop offset="95%" stopColor="#dfff73" stopOpacity={0}/>
        </linearGradient>
      </defs>
      <CartesianGrid stroke="rgba(255,255,255,.05)" vertical={false}/>
      <XAxis dataKey="index" stroke="#64748b" tick={{fontSize:10}}/>
      <YAxis domain={[1,100]} stroke="#64748b" tick={{fontSize:10}}/>
      <Tooltip contentStyle={{background:'#11141a',border:'1px solid rgba(255,255,255,.08)',borderRadius:'10px',fontSize:'12px'}}/>
      <Area type="monotone" dataKey="elo" stroke="#dfff73" strokeWidth={3} fill="url(#elo)"/>
    </AreaChart>
  </ResponsiveContainer>
}
