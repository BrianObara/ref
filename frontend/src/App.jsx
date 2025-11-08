import Weather from './componets/Wether.jsx'
import UserStatus from './componets/UserStatus.jsx'
import Greetings from './componets/Greetings.jsx'

const temp = 20

const App = () => {
  return (
    <div>
    <Weather temperature={temp}/>
    <UserStatus loggedIn={true} isAdmin={false}/>
    <Greetings isMorning={true}/>
    </div>
  )
}

export default App
