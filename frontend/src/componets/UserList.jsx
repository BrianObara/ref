import React from 'react'

const users = [
  { id: 1, name: "Alice", age: 28 },
  { id: 2, name: "Bob", age: 25 },
  { id: 3, name: "Charlie", age: 30 }
]

const UserList = () => {
  return (
    <div>
      {users.map(user => (
        <div key={user.id}>
          <h2>{user.name}</h2>
          <p>Age: {user.age}</p>
        </div>
      ))}
    </div>
  )
}

export default UserList
