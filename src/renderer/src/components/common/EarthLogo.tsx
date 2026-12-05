import earthLogo from '@/assets/earth-diary-icon.png'

export function EarthLogo({ className = 'size-10' }: { className?: string }): React.JSX.Element {
  return <img className={className} src={earthLogo} alt="地球带货日记" />
}
