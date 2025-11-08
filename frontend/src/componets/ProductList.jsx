import React from 'react'

const products = [
  { id: 1, name: "Wireless Headphones", price: 99.99 },
  { id: 2, name: "Bluetooth Speaker", price: 49.99 },
  { id: 3, name: "Smartwatch", price: 199.99 }
]

const ProductList = () => {
  return (
    <div>
     {products.map(product => (
       <div key={product.id}>
         <h2>{product.name}</h2>
         <p>Price: ${product.price}</p>
       </div>
     ))}
    </div>
  )
}

export default ProductList
