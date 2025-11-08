
const Weather = (props) => {
  if (props.temperature < 15) {
    return <p>It's cold outside</p>
  } else if (props.temperature >= 15 && props.temperature <= 25) {
    return <p>It's a {props.condition} day</p>
  } else {
    return <p>It's hot outside</p>
  }
}

export default Weather
